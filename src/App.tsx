import { useEffect, useState } from "react";
import { ToolbarWindow } from "./windows/ToolbarWindow";
import { ActionWindow } from "./windows/ActionWindow";
import { QuickAskWindow } from "./windows/QuickAskWindow";
import { SettingsWindow } from "./windows/SettingsWindow";
import { ScreenshotWindow } from "./windows/ScreenshotWindow";
import { PinWindow } from "./windows/PinWindow";
import { CaptureWindow } from "./windows/CaptureWindow";
import { ChooseWrapWindow } from "./windows/ChooseWrapWindow";
import { MobileWrapWindow } from "./windows/MobileWrapWindow";
import { QrResultWindow } from "./windows/QrResultWindow";
import { ScreenshotLibraryWindow } from "./windows/ScreenshotLibraryWindow";
import { AppWindow } from "./components/AppWindow";

function getRoute(): string {
  return window.location.hash.replace(/^#/, "") || "/settings";
}

export function App() {
  const [route, setRoute] = useState(getRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(getRoute());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  switch (route) {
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
