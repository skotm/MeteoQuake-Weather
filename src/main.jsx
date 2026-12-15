import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { installDebugLogCapture } from "./state/debugLog.js";
import "@fontsource-variable/inter";
import "@fontsource-variable/noto-sans-jp";
import "./styles.css";

// 起動直後のエラーも拾えるよう、描画前にログ横取りを仕掛ける。
installDebugLogCapture();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
