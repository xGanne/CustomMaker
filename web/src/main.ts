import "./style.css";

import { isNativeApp } from "./core/network";
import { startApp } from "./ui/app";

startApp();

// só no site: no app Android os arquivos já estão no aparelho, e um cache prenderia a versão antiga
if (import.meta.env.PROD && !isNativeApp() && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch(() => {
    // sem ele o site funciona igual, só não abre sem internet
  });
}
