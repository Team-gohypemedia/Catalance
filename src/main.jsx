import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "./index.css";
import App from "./App.jsx";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/shared/context/AuthContext";
import { NotificationProvider } from "@/shared/context/NotificationContext";
import { ThemeProvider } from "@/components/providers/theme-provider";
import ScrollToTop from "@/components/common/ScrollToTop";
import MetaPixelPageTracker from "@/components/common/MetaPixelPageTracker";
import PaymentMethodChooser from "@/components/common/PaymentMethodChooser";

import "./font.css";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <ScrollToTop />
      <MetaPixelPageTracker />
      <AuthProvider>
        <NotificationProvider>
          <ThemeProvider defaultTheme="light" storageKey="catalance-theme">
            <App />
            <Toaster richColors position="top-right" />
            <PaymentMethodChooser />
          </ThemeProvider>
        </NotificationProvider>
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
