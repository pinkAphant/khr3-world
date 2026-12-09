import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));
const packages = [
  "@dimforge/rapier3d-compat",
  "@khr3/c12",
  "@khr3/core",
  "@khr3/roads",
  "@pinkaphant/ecctrl",
  "@pinkaphant/kolmo",
  "@react-three/fiber",
  "@react-three/rapier",
  "koota",
  "react",
  "react-dom",
  "three",
];

export default defineConfig({
  publicDir: false,
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: false,
    sourcemap: true,
    lib: {
      entry: path.resolve(root, "src/index.ts"),
      formats: ["es"],
      fileName: () => "index.js",
    },
    rolldownOptions: {
      external: (id) => packages.some((name) => id === name || id.startsWith(`${name}/`)),
    },
  },
});
