/// <reference types="vite/client" />
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { Shell } from "./shell";
import "./style.css";
const root = document.getElementById("root");
if (!root) throw new Error("找不到应用挂载点");
createRoot(root).render(
  <BrowserRouter>
    <Shell />
  </BrowserRouter>,
);
