import { createRoot } from "react-dom/client";
import App from "./App";
import { initTelegram } from "./lib/tg";
import "./styles.css";

initTelegram();

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(<App />);
