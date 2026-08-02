import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// `base: "./"` makes built asset URLs relative, so the bundle loads from the `tauri://`
// origin in the desktop shell (absolute `/assets` 404s there); a server-hosted build is
// unaffected. Dev runs on a fixed port (1430) with strictPort so the Tauri webview always
// loads the vite instance Tauri itself spawns (a drifting port would make the window load a
// stale/other server). `tauri.conf.json` devUrl must match this.
export default defineConfig(function (_a) {
    var command = _a.command;
    var devToken = "";
    if (command === "serve") {
        var state = process.env.COWORKER_STATE_DIR ||
            (process.platform === "win32"
                ? path.join(process.env.APPDATA || os.homedir(), "coworker")
                : path.join(os.homedir(), ".config", "coworker"));
        try {
            devToken = fs.readFileSync(path.join(state, "sidecar-8765.token"), "utf8").trim();
        }
        catch (_b) {
            // The Tauri CLI injects its in-memory token at runtime. Plain browser dev
            // shows the normal startup retry until the standalone server/token file exists.
        }
    }
    return {
        base: "./",
        plugins: [react()],
        server: {
            port: 1430,
            strictPort: true,
            // Cargo locks files under src-tauri/target while linking; Vite watching them
            // crashes with EBUSY on Windows and kills tauri's beforeDevCommand.
            watch: {
                ignored: [
                    "**/src-tauri/**",
                    "**/target/**",
                    path.resolve(__dirname, "src-tauri"),
                ],
            },
        },
        define: { __COWORKER_DEV_TOKEN__: JSON.stringify(devToken) },
        // Tauri CLI looks for these; harmless for the browser build.
        clearScreen: false,
        envPrefix: ["VITE_", "TAURI_"],
    };
});
