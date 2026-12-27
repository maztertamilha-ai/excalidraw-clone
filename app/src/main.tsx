import { createRoot } from "react-dom/client";
import "./styles.css";

// Excalidraw 0.18 resolves its font URLs from `window.EXCALIDRAW_ASSET_PATH` when
// the module is first evaluated. Point it at the bundled asset root (the copied
// fonts in public/fonts) *before* the dynamic import below, so dev and production
// both load every asset locally instead of from unpkg.
window.EXCALIDRAW_ASSET_PATH = new URL(import.meta.env.BASE_URL, window.location.href).href;

function requireRootElement(): HTMLElement {
  const element = document.getElementById("root");
  if (!element) {
    throw new Error("Root element #root was not found in index.html");
  }
  return element;
}

const rootElement = requireRootElement();

void import("./App")
  .then(({ default: App }) => {
    createRoot(rootElement).render(<App />);
  })
  .catch((error: unknown) => {
    console.error("Failed to start Excalidraw", error);
    rootElement.textContent = "Excalidraw failed to start. See the developer console for details.";
  });
