import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { consumeOAuthHashOnBoot } from "./lib/gmailSubscriptions";
import "./styles.css";
import "./vault-design.css";

const oauthBoot = consumeOAuthHashOnBoot();

if (!oauthBoot.handledInPopup) {
  const queryClient = new QueryClient();

  if (import.meta.env.PROD && "serviceWorker" in navigator) {
    const appBase = new URL(import.meta.env.BASE_URL, document.baseURI);
    let refreshing = false;

    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });

    navigator.serviceWorker
      .register(new URL("sw.js", appBase), { scope: appBase.pathname })
      .then((registration) => {
        const notifyUpdate = (worker: ServiceWorker | null) => {
          if (!worker) return;
          window.dispatchEvent(new CustomEvent("vault-tree:sw-update", { detail: { worker } }));
        };

        if (registration.waiting && navigator.serviceWorker.controller) {
          notifyUpdate(registration.waiting);
        }

        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              notifyUpdate(installing);
            }
          });
        });
      })
      .catch((cause: unknown) => console.error("Service worker registration failed", cause));
  }

  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </React.StrictMode>
  );
}
