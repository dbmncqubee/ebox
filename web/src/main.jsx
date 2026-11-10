import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./styles/index.css";
import App from "./app/App.jsx";
import { AppProvider } from "./app/state.jsx";
import { initFocusMode } from "./lib/focus.js";
import { initScreenCorners } from "./lib/screen.js";

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <AppProvider>
      <App />
    </AppProvider>
  </BrowserRouter>,
);

initFocusMode();
initScreenCorners();
