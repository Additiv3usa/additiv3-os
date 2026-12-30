/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          blue: "#1677FF",
          cobalt: "#2F54EB",
          cyan: "#13C2C2",
        },
        // Authentic Mainsail Material Matte Dark surfaces
        surface: {
          950: "#121212",
          900: "#1E1E1E",
          850: "#242424",
          800: "#272727",
          700: "#333333",
        },
      },
    },
  },
  plugins: [],
};
