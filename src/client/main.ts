// Entry point: find the root element and start the game on this device.
import { BOARD_SIZES } from "../shared/config";
import { startApp } from "./app";

const root = document.getElementById("app");
if (root) startApp(root, window.localStorage, BOARD_SIZES);
