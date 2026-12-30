from __future__ import annotations

import asyncio
import base64
import hashlib
import re
import ssl
import struct
from typing import AsyncIterator
from urllib.parse import unquote, urljoin, urlparse


# ---------- Minimal H.264 SPS Exp-Golomb Width/Height Parser ----------

class _BitReader:
    def __init__(self, data: bytes) -> None:
        self.data = data
        self.bit_pos = 0

    def read_bits(self, n: int) -> int:
        val = 0
        for _ in range(n):
            byte_i = self.bit_pos >> 3
            if byte_i >= len(self.data):
                return val
            bit_i = 7 - (self.bit_pos & 7)
            val = (val << 1) | ((self.data[byte_i] >> bit_i) & 1)
            self.bit_pos += 1
        return val

    def read_ue(self) -> int:
        zeros = 0
        while self.bit_pos < len(self.data) * 8 and self.read_bits(1) == 0:
            zeros += 1
            if zeros > 31:
                return 0
        return ((1 << zeros) - 1) + self.read_bits(zeros)

    def read_se(self) -> int:
        v = self.read_ue()
        return (v + 1) >> 1 if (v & 1) else -(v >> 1)


def _ebsp_to_rbsp(nal: bytes) -> bytes:
    out = bytearray()
    i = 0
    n = len(nal)
    while i < n:
        if i + 2 < n and nal[i] == 0 and nal[i + 1] == 0 and nal[i + 2] == 3:
            out.extend((0, 0))
            i += 3
        else:
            out.append(nal[i])
            i += 1
    return bytes(out)


def parse_sps_dimensions(sps: bytes) -> tuple[int, int]:
    """Parse exact video width and height from an H.264 SPS NAL unit."""
    try:
        rbsp = _ebsp_to_rbsp(sps[1:])
        br = _BitReader(rbsp)
        profile_idc = br.read_bits(8)
        br.read_bits(8)  # constraints
        br.read_bits(8)  # level_idc
        br.read_ue()  # seq_parameter_set_id
        chroma_format_idc = 1
        if profile_idc in (100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134):
            chroma_format_idc = br.read_ue()
            if chroma_format_idc == 3:
                br.read_bits(1)
            br.read_ue()  # bit_depth_luma
            br.read_ue()  # bit_depth_chroma
            br.read_bits(1)
            if br.read_bits(1):  # seq_scaling_matrix_present_flag
                cnt = 8 if chroma_format_idc != 3 else 12
                for i in range(cnt):
                    if br.read_bits(1):
                        size = 16 if i < 6 else 64
                        last_scale = next_scale = 8
                        for _ in range(size):
                            if next_scale != 0:
                                delta = br.read_se()
                                next_scale = (last_scale + delta + 256) % 256
                            last_scale = last_scale if next_scale == 0 else next_scale
        br.read_ue()  # log2_max_frame_num_minus4
        poc_type = br.read_ue()
        if poc_type == 0:
            br.read_ue()
        elif poc_type == 1:
            br.read_bits(1)
            br.read_se()
            br.read_se()
            for _ in range(br.read_ue()):
                br.read_se()
        br.read_ue()  # max_num_ref_frames
        br.read_bits(1)
        pic_w_mbs = br.read_ue() + 1
        pic_h_map_units = br.read_ue() + 1
        frame_mbs_only = br.read_bits(1)
        if not frame_mbs_only:
            br.read_bits(1)
        br.read_bits(1)
        crop_l = crop_r = crop_t = crop_b = 0
        if br.read_bits(1):  # frame_cropping_flag
            crop_l = br.read_ue()
            crop_r = br.read_ue()
            crop_t = br.read_ue()
            crop_b = br.read_ue()
        sub_w = 2 if chroma_format_idc in (1, 2) else 1
        sub_h = 2 if chroma_format_idc == 1 else 1
        w = pic_w_mbs * 16 - (crop_l + crop_r) * sub_w
        h = (2 - frame_mbs_only) * pic_h_map_units * 16 - (crop_t + crop_b) * sub_h * (2 - frame_mbs_only)
        if 160 <= w <= 7680 and 120 <= h <= 4320:
            return w, h
    except Exception:
        pass
    return 1920, 1080


# ---------- Pure-Python ISO BMFF Fragmented MP4 (fMP4) Muxer ----------

def _box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I", 8 + len(payload)) + box_type + payload


def _fullbox(box_type: bytes, version: int, flags: int, payload: bytes) -> bytes:
    hdr = struct.pack(">I", (version << 24) | (flags & 0xFFFFFF))
    return _box(box_type, hdr + payload)


def build_fmp4_init_segment(sps: bytes, pps: bytes, timescale: int = 90000) -> tuple[bytes, str]:
    """Build an MSE-compliant fMP4 initialization segment (ftyp + moov) for H.264."""
    width, height = parse_sps_dimensions(sps)
    profile = sps[1] if len(sps) > 1 else 0x64
    compat = sps[2] if len(sps) > 2 else 0x00
    level = sps[3] if len(sps) > 3 else 0x29
    codec_str = f"avc1.{profile:02x}{compat:02x}{level:02x}"

    ftyp = _box(b"ftyp", b"isom" + struct.pack(">I", 512) + b"isomiso5iso6mp41avc1")

    # mvhd (version 0)
    matrix = struct.pack(">9I", 0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000)
    mvhd = _fullbox(
        b"mvhd",
        0,
        0,
        struct.pack(">IIII", 0, 0, timescale, 0)
        + struct.pack(">IH", 0x00010000, 0x0100)
        + b"\x00" * 10
        + matrix
        + b"\x00" * 24
        + struct.pack(">I", 2),
    )

    # tkhd (version 0, flags=3 track enabled + in movie)
    tkhd = _fullbox(
        b"tkhd",
        0,
        3,
        struct.pack(">IIIII", 0, 0, 1, 0, 0)
        + b"\x00" * 8
        + struct.pack(">HHHH", 0, 0, 0, 0)
        + matrix
        + struct.pack(">II", width << 16, height << 16),
    )

    # mdia
    mdhd = _fullbox(b"mdhd", 0, 0, struct.pack(">IIIIHH", 0, 0, timescale, 0, 0x55C4, 0))
    hdlr = _fullbox(b"hdlr", 0, 0, struct.pack(">I", 0) + b"vide" + b"\x00" * 12 + b"VideoHandler\x00")
    vmhd = _fullbox(b"vmhd", 0, 1, struct.pack(">HHHH", 0, 0, 0, 0))
    dref = _fullbox(b"dref", 0, 0, struct.pack(">I", 1) + _fullbox(b"url ", 0, 1, b""))
    dinf = _box(b"dinf", dref)

    # avcC box
    avcc_payload = (
        struct.pack(">BBBBBB", 1, profile, compat, level, 0xFF, 0xE1)
        + struct.pack(">H", len(sps))
        + sps
        + struct.pack(">BH", 1, len(pps))
        + pps
    )
    avcc = _box(b"avcC", avcc_payload)
    avc1_payload = (
        b"\x00" * 6
        + struct.pack(">H", 1)  # data_reference_index
        + b"\x00" * 16
        + struct.pack(">HH", width, height)
        + struct.pack(">II", 0x00480000, 0x00480000)
        + struct.pack(">IH", 0, 1)
        + b"\x00" * 32
        + struct.pack(">HH", 0x0018, 0xFFFF)
        + avcc
    )
    stsd = _fullbox(b"stsd", 0, 0, struct.pack(">I", 1) + _box(b"avc1", avc1_payload))
    empty_tbl = lambda t: _fullbox(t, 0, 0, struct.pack(">I", 0))
    stsz = _fullbox(b"stsz", 0, 0, struct.pack(">II", 0, 0))
    stbl = _box(
        b"stbl",
        stsd + empty_tbl(b"stts") + empty_tbl(b"stsc") + stsz + empty_tbl(b"stco"),
    )
    minf = _box(b"minf", vmhd + dinf + stbl)
    mdia = _box(b"mdia", mdhd + hdlr + minf)
    trak = _box(b"trak", tkhd + mdia)

    trex = _fullbox(b"trex", 0, 0, struct.pack(">IIIII", 1, 1, 3000, 0, 0))
    mvex = _box(b"mvex", trex)
    moov = _box(b"moov", mvhd + trak + mvex)
    return ftyp + moov, f'video/mp4; codecs="{codec_str}"'


def build_fmp4_media_segment(
    seq_num: int,
    base_decode_time: int,
    duration: int,
    nal_units: list[bytes],
    is_keyframe: bool,
) -> bytes:
    """Wrap one H.264 Access Unit into a valid fMP4 moof + mdat segment."""
    mdat_body = b"".join(struct.pack(">I", len(n)) + n for n in nal_units)
    sample_size = len(mdat_body)
    # Sample flags: sync/IDR = 0x02000000, non-sync = 0x01010000
    sample_flags = 0x02000000 if is_keyframe else 0x01010000

    mfhd = _fullbox(b"mfhd", 0, 0, struct.pack(">I", seq_num))
    # tfhd flags: 0x020000 (default-base-is-moof)
    tfhd = _fullbox(b"tfhd", 0, 0x020000, struct.pack(">I", 1))
    # tfdt version 1 (64-bit decode time)
    tfdt = _fullbox(b"tfdt", 1, 0, struct.pack(">Q", base_decode_time))
    # trun flags: 0x000001 (data-offset) | 0x000100 (duration) | 0x000200 (size) | 0x000400 (flags)
    trun_flags = 0x000701
    # Precompute moof size so data_offset points exactly to mdat_body (moof_size + 8)
    dummy_trun = _fullbox(
        b"trun",
        0,
        trun_flags,
        struct.pack(">IiIII", 1, 0, duration, sample_size, sample_flags),
    )
    moof_size = len(_box(b"moof", mfhd + _box(b"traf", tfhd + tfdt + dummy_trun)))
    data_offset = moof_size + 8
    trun = _fullbox(
        b"trun",
        0,
        trun_flags,
        struct.pack(">IiIII", 1, data_offset, duration, sample_size, sample_flags),
    )
    moof = _box(b"moof", mfhd + _box(b"traf", tfhd + tfdt + trun))
    mdat = _box(b"mdat", mdat_body)
    return moof + mdat


# ---------- Pure-Python Async RTSPS (TLS) Client -> fMP4 Segment Generator ----------

def _digest_header(method: str, uri: str, user: str, pwd: str, realm: str, nonce: str) -> str:
    ha1 = hashlib.md5(f"{user}:{realm}:{pwd}".encode()).hexdigest()
    ha2 = hashlib.md5(f"{method}:{uri}".encode()).hexdigest()
    resp = hashlib.md5(f"{ha1}:{nonce}:{ha2}".encode()).hexdigest()
    return f'Digest username="{user}", realm="{realm}", nonce="{nonce}", uri="{uri}", response="{resp}"'


async def _read_rtsp_response(reader: asyncio.StreamReader) -> tuple[int, dict[str, str], bytes]:
    raw_headers = bytearray()
    while True:
        b = await asyncio.wait_for(reader.readexactly(1), timeout=8.0)
        if b == b"$" and not raw_headers:
            # Skip any interleaved RTP packet arriving while reading a control response
            hdr = await asyncio.wait_for(reader.readexactly(3), timeout=5.0)
            pkt_len = struct.unpack(">H", hdr[1:3])[0]
            await asyncio.wait_for(reader.readexactly(pkt_len), timeout=5.0)
            continue
        raw_headers.extend(b)
        if raw_headers.endswith(b"\r\n\r\n"):
            break

    lines = raw_headers.decode("utf-8", errors="ignore").split("\r\n")
    status_line = lines[0] if lines else "RTSP/1.0 500"
    m_code = re.search(r"RTSP/\d\.\d\s+(\d+)", status_line)
    code = int(m_code.group(1)) if m_code else 500
    headers: dict[str, str] = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()

    body = b""
    cl = int(headers.get("content-length", "0") or "0")
    if cl > 0:
        body = await asyncio.wait_for(reader.readexactly(cl), timeout=8.0)
    return code, headers, body


async def stream_rtsps_to_fmp4(
    rtsp_url: str,
) -> AsyncIterator[tuple[str, bytes | str]]:
    """
    Connect to a Bambu H2D/P2S RTSPS stream (or standard RTSP) over TCP interleaved RTP
    and yield:
      ("mime", 'video/mp4; codecs="avc1.xxxxxx"')
      ("init", <ftyp+moov bytes>)
      ("segment", <moof+mdat bytes>) ...
    """
    parsed = urlparse(rtsp_url)
    use_tls = parsed.scheme.lower() == "rtsps"
    host = parsed.hostname or ""
    port = parsed.port or (322 if use_tls else 554)
    user = unquote(parsed.username or "bblp")
    pwd = unquote(parsed.password or "")
    path = parsed.path or "/streaming/live/1"
    if parsed.query:
        path += f"?{parsed.query}"
    clean_url = f"{parsed.scheme}://{host}:{port}{path}"

    ctx = None
    if use_tls:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE

    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(host, port, ssl=ctx), timeout=6.0
    )

    cseq = 0
    realm = ""
    nonce = ""
    auth_mode = ""  # "digest" | "basic"
    session_id = ""

    async def send_req(method: str, uri: str, extra: list[str] | None = None) -> tuple[int, dict[str, str], bytes]:
        nonlocal cseq, realm, nonce, auth_mode
        cseq += 1
        hdrs = [f"{method} {uri} RTSP/1.0", f"CSeq: {cseq}", "User-Agent: Additiv3OS/1.1"]
        if session_id:
            hdrs.append(f"Session: {session_id}")
        if extra:
            hdrs.extend(extra)
        if auth_mode == "digest":
            hdrs.append(f"Authorization: {_digest_header(method, uri, user, pwd, realm, nonce)}")
        elif auth_mode == "basic":
            tok = base64.b64encode(f"{user}:{pwd}".encode()).decode()
            hdrs.append(f"Authorization: Basic {tok}")
        writer.write(("\r\n".join(hdrs) + "\r\n\r\n").encode("utf-8"))
        await writer.drain()
        code, rh, body = await _read_rtsp_response(reader)

        if code == 401 and "www-authenticate" in rh and not auth_mode:
            wa = rh["www-authenticate"]
            if "digest" in wa.lower():
                mr = re.search(r'realm="([^"]+)"', wa)
                mn = re.search(r'nonce="([^"]+)"', wa)
                if mr and mn:
                    realm, nonce, auth_mode = mr.group(1), mn.group(1), "digest"
                    return await send_req(method, uri, extra)
            else:
                auth_mode = "basic"
                return await send_req(method, uri, extra)
        return code, rh, body

    try:
        # 1. DESCRIBE -> extract SDP, track control, SPS & PPS
        code, rh, sdp_bytes = await send_req("DESCRIBE", clean_url, ["Accept: application/sdp"])
        if code != 200:
            raise RuntimeError(f"RTSP DESCRIBE failed (HTTP/RTSP {code})")

        sdp = sdp_bytes.decode("utf-8", errors="ignore")
        content_base = rh.get("content-base", clean_url)
        if not content_base.endswith("/"):
            content_base += "/"

        track_ctrl = "track1"
        sps = b""
        pps = b""
        in_video = False
        for line in sdp.splitlines():
            line = line.strip()
            if line.startswith("m=video"):
                in_video = True
            elif line.startswith("m="):
                in_video = False
            elif in_video and line.startswith("a=control:"):
                track_ctrl = line.split(":", 1)[1].strip()
            elif in_video and "sprop-parameter-sets=" in line:
                m_sprop = re.search(r"sprop-parameter-sets=([^;\s]+)", line)
                if m_sprop:
                    parts = m_sprop.group(1).split(",")
                    if len(parts) >= 1 and parts[0]:
                        sps = base64.b64decode(parts[0])
                    if len(parts) >= 2 and parts[1]:
                        pps = base64.b64decode(parts[1])

        setup_uri = track_ctrl if track_ctrl.startswith("rtsp") else urljoin(content_base, track_ctrl)

        # 2. SETUP interleaved RTP over TCP
        code, rh, _ = await send_req(
            "SETUP", setup_uri, ["Transport: RTP/AVP/TCP;unicast;interleaved=0-1"]
        )
        if code != 200:
            raise RuntimeError(f"RTSP SETUP failed ({code})")
        session_id = rh.get("session", "").split(";")[0].strip()

        # 3. PLAY
        play_uri = rh.get("content-base", clean_url)
        code, _, _ = await send_req("PLAY", play_uri, ["Range: npt=0.000-"])
        if code != 200:
            raise RuntimeError(f"RTSP PLAY failed ({code})")

        init_sent = False
        if sps and pps:
            init_seg, mime = build_fmp4_init_segment(sps, pps)
            yield ("mime", mime)
            yield ("init", init_seg)
            init_sent = True

        # 4. Read interleaved RTP packets -> depacketize H.264 -> emit fMP4 segments
        fu_buf = bytearray()
        au_nals: list[bytes] = []
        au_ts: int | None = None
        got_keyframe = False
        seq_num = 1
        decode_time = 0
        prev_rtp_ts: int | None = None
        last_keepalive = asyncio.get_running_loop().time()

        async def flush_au(cur_ts: int) -> bytes | None:
            nonlocal got_keyframe, seq_num, decode_time, prev_rtp_ts, sps, pps, init_sent
            if not au_nals:
                return None
            frame_nals: list[bytes] = []
            is_idr = False
            for n in au_nals:
                if not n:
                    continue
                nt = n[0] & 0x1F
                if nt == 7:
                    sps = n
                elif nt == 8:
                    pps = n
                elif nt == 5:
                    is_idr = True
                    frame_nals.append(n)
                elif nt in (1, 6):
                    frame_nals.append(n)
            au_nals.clear()
            if not frame_nals:
                return None
            if not got_keyframe:
                if not is_idr:
                    return None
                got_keyframe = True
                prev_rtp_ts = cur_ts

            dur = 3000
            if prev_rtp_ts is not None:
                diff = (cur_ts - prev_rtp_ts) & 0xFFFFFFFF
                if 500 <= diff <= 90000:
                    dur = diff
            prev_rtp_ts = cur_ts

            seg = build_fmp4_media_segment(seq_num, decode_time, dur, frame_nals, is_idr)
            seq_num += 1
            decode_time += dur
            return seg

        while True:
            now_t = asyncio.get_running_loop().time()
            if now_t - last_keepalive > 25.0:
                last_keepalive = now_t
                cseq += 1
                ka = [f"GET_PARAMETER {clean_url} RTSP/1.0", f"CSeq: {cseq}", f"Session: {session_id}"]
                if auth_mode == "digest":
                    ka.append(f"Authorization: {_digest_header('GET_PARAMETER', clean_url, user, pwd, realm, nonce)}")
                writer.write(("\r\n".join(ka) + "\r\n\r\n").encode("utf-8"))
                await writer.drain()

            magic = await asyncio.wait_for(reader.readexactly(1), timeout=15.0)
            if magic != b"$":
                # Properly drain an entire async RTSP keepalive reply (headers ending with \r\n\r\n + optional body)
                resp_buf = bytearray(magic)
                while not resp_buf.endswith(b"\r\n\r\n"):
                    b_ch = await asyncio.wait_for(reader.readexactly(1), timeout=5.0)
                    resp_buf.extend(b_ch)
                    if len(resp_buf) > 8192:
                        break
                cl_match = re.search(rb"(?i)content-length:\s*(\d+)", bytes(resp_buf))
                if cl_match:
                    cl_len = int(cl_match.group(1))
                    if 0 < cl_len <= 65536:
                        await asyncio.wait_for(reader.readexactly(cl_len), timeout=5.0)
                continue

            ch_len = await asyncio.wait_for(reader.readexactly(3), timeout=5.0)
            channel = ch_len[0]
            pkt_len = struct.unpack(">H", ch_len[1:3])[0]
            pkt = await asyncio.wait_for(reader.readexactly(pkt_len), timeout=8.0)
            if channel != 0 or len(pkt) < 12:
                continue

            b0, b1 = pkt[0], pkt[1]
            csrc_cnt = b0 & 0x0F
            has_ext = bool(b0 & 0x10)
            has_pad = bool(b0 & 0x20)
            marker = bool(b1 & 0x80)
            rtp_ts = struct.unpack(">I", pkt[4:8])[0]

            off = 12 + csrc_cnt * 4
            if has_ext and len(pkt) >= off + 4:
                ext_words = struct.unpack(">H", pkt[off + 2 : off + 4])[0]
                off += 4 + ext_words * 4
            end = len(pkt) - (pkt[-1] if has_pad and pkt else 0)
            if off >= end:
                continue
            payload = pkt[off:end]

            if au_ts is not None and rtp_ts != au_ts:
                if not init_sent and sps and pps:
                    init_seg, mime = build_fmp4_init_segment(sps, pps)
                    yield ("mime", mime)
                    yield ("init", init_seg)
                    init_sent = True
                seg = await flush_au(au_ts)
                if seg and init_sent:
                    yield ("segment", seg)
            au_ts = rtp_ts

            nal_type = payload[0] & 0x1F
            if 1 <= nal_type <= 23:
                au_nals.append(payload)
            elif nal_type == 24:  # STAP-A
                p_off = 1
                while p_off + 2 <= len(payload):
                    sz = struct.unpack(">H", payload[p_off : p_off + 2])[0]
                    p_off += 2
                    if p_off + sz <= len(payload):
                        au_nals.append(payload[p_off : p_off + sz])
                    p_off += sz
            elif nal_type == 28 and len(payload) >= 2:  # FU-A
                fu_ind = payload[0]
                fu_hdr = payload[1]
                start_bit = bool(fu_hdr & 0x80)
                end_bit = bool(fu_hdr & 0x40)
                if start_bit:
                    fu_buf.clear()
                    reconstructed_hdr = (fu_ind & 0xE0) | (fu_hdr & 0x1F)
                    fu_buf.append(reconstructed_hdr)
                    fu_buf.extend(payload[2:])
                elif fu_buf:
                    fu_buf.extend(payload[2:])
                if end_bit and fu_buf:
                    au_nals.append(bytes(fu_buf))
                    fu_buf.clear()

            if marker and au_nals:
                if not init_sent and sps and pps:
                    init_seg, mime = build_fmp4_init_segment(sps, pps)
                    yield ("mime", mime)
                    yield ("init", init_seg)
                    init_sent = True
                seg = await flush_au(rtp_ts)
                if seg and init_sent:
                    yield ("segment", seg)
    finally:
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
