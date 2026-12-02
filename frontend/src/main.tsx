import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { ProjectorOutputView } from "./components/ProjectorOutputView";

const isProjectorMode =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("mode") === "projector";

const rootEl = document.getElementById("root");
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      {isProjectorMode ? <ProjectorOutputView /> : <App />}
    </React.StrictMode>
  );
}
