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
      "@pinkaphant/ecctrl",
      "@pinkaphant/kolmo",
      "koota",
      "zustand",
    ],
  },
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "three",
      "three-mesh-bvh",
      "koota",
      "koota/react",
      "zustand",
      "@react-three/fiber",
      "@react-three/drei",
      "@react-three/rapier",
      "@khr3/core",
      "@khr3/core/react",
      "@khr3/core/vehicle",
      "@pinkaphant/ecctrl",
      "@pinkaphant/ecctrl/vehicle",
      "@pinkaphant/ecctrl/gravity",
      "@pinkaphant/kolmo",
      "@pinkaphant/kolmo/ecs",
      "@pinkaphant/kolmo/cars",
      "@pinkaphant/kolmo/replay",
      "@pinkaphant/kolmo/gate",
    ],
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  build: {
    target: "es2022",
    sourcemap: true,
    emptyOutDir: true,
  },
});
