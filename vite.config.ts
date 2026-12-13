import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    dedupe: [
      "react",
      "react-dom",
      "three",
      "three-mesh-bvh",
      "@react-three/fiber",
      "@react-three/drei",
      "@react-three/rapier",
      "@dimforge/rapier3d-compat",
      "@khr3/core",
      "@khr3/roads",
      "@khr3/c12",
      "@pinkaphant/ecctrl",
      "koota",
      "zustand",
    ],
  },
  optimizeDeps: {
    entries: ["index.html"],
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "three",
      "three-mesh-bvh",
      "koota",
      "zustand",
      "@react-three/fiber",
      "@react-three/drei",
      "@react-three/rapier",
      "@khr3/core",
      "@khr3/core/gate",
      "@khr3/core/react",
      "@khr3/core/vehicle",
      "@khr3/roads",
      "@khr3/c12",
      "@pinkaphant/ecctrl",
      "@pinkaphant/ecctrl/vehicle",
      "@pinkaphant/ecctrl/gravity",
    ],
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    hmr: false,
    watch: {
      ignored: ["**/public/**", "**/dist/**", "**/.playwright-cli/**"],
    },
  },
  build: {
    target: "es2022",
    sourcemap: true,
    emptyOutDir: true,
  },
});
