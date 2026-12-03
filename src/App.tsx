import { lazy, Suspense, useEffect, useState } from "react";
import { AppWindow } from "./components/AppWindow";

const ToolbarWindow = lazy(() => import("./windows/ToolbarWindow").then(module => ({ default: module.ToolbarWindow })));
const ActionWindow = lazy(() => import("./windows/ActionWindow").then(module => ({ default: module.ActionWindow })));
const QuickAskWindow = lazy(() => import("./windows/QuickAskWindow").then(module => ({ default: module.QuickAskWindow })));
const SettingsWindow = lazy(() => import("./windows/SettingsWindow").then(module => ({ default: module.SettingsWindow })));
const ScreenshotWindow = lazy(() => import("./windows/ScreenshotWindow").then(module => ({ default: module.ScreenshotWindow })));
const PinWindow = lazy(() => import("./windows/PinWindow").then(module => ({ default: module.PinWindow })));
const CaptureWindow = lazy(() => import("./windows/CaptureWindow").then(module => ({ default: module.CaptureWindow })));
const ChooseWrapWindow = lazy(() => import("./windows/ChooseWrapWindow").then(module => ({ default: module.ChooseWrapWindow })));
const MobileWrapWindow = lazy(() => import("./windows/MobileWrapWindow").then(module => ({ default: module.MobileWrapWindow })));
const QrResultWindow = lazy(() => import("./windows/QrResultWindow").then(module => ({ default: module.QrResultWindow })));
const ScreenshotLibraryWindow = lazy(() => import("./windows/ScreenshotLibraryWindow").then(module => ({ default: module.ScreenshotLibraryWindow })));
const TrayMenuWindow = lazy(() => import("./windows/TrayMenuWindow").then(module => ({ default: module.TrayMenuWindow })));

function getRoute(): string {
  return window.location.hash.replace(/^#/, "") || "/settings";
}

export function App() {
  return <Suspense fallback={<div className="window-frame"><div className="window-content window-loading" role="status">正在准备…</div></div>}><WindowRoute /></Suspense>;
}

function WindowRoute() {
  const [route, setRoute] = useState(getRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(getRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  switch (route) {
    case "/tray-menu":
      return <TrayMenuWindow />;
    case "/screenshots":
      return <AppWindow title="我的图片"><ScreenshotLibraryWindow /></AppWindow>;
    case "/qrcode":
      return <QrResultWindow />;
    case "/toolbar":
      return <ToolbarWindow />;
    case "/action":
      return <ActionWindow />;
    case "/quick-ask":
      return <QuickAskWindow />;
    case "/screenshot":
      return <ScreenshotWindow />;
    case "/pin":
      return <PinWindow />;
    case "/capture":
      return <CaptureWindow />;
    case "/chooseWrap":
      return <ChooseWrapWindow />;
    case "/mobileWrap":
      return <MobileWrapWindow />;
    case "/settings":
    default:
      return <AppWindow title="设置"><SettingsWindow /></AppWindow>;
  }
}
