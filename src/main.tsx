import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Bootstrap } from "./Bootstrap";
import "./styles.css";
import "./pages.css";

const root = document.getElementById("root");
if (root === null) throw new Error("index.html has no #root element");

createRoot(root).render(
  <StrictMode>
    <Bootstrap />
  </StrictMode>,
);
