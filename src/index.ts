import { ExtensionContext } from "@foxglove/extension";

import { initThrusterMonitorPanel } from "./ThrusterMonitorPanel";

export function activate(extensionContext: ExtensionContext): void {
  extensionContext.registerPanel({
    name: "Thruster Monitor",
    initPanel: initThrusterMonitorPanel,
  });
}
