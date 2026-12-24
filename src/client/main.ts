// Entry point: find the root element and start the game on this phone.
import { BOARD_DOTS } from "../shared/config";
import { startApp } from "./app";

const root = document.getElementById("app");
if (root) startApp(root, window.localStorage, BOARD_DOTS);
