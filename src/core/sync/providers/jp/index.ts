import type { BrowserSource } from "../../../../types/sync";
import type { BrowserProvider } from "../../provider";
import { munetProvider } from "./munet";
import { otogameProvider } from "./otogame";
import { rinProvider } from "./rin";

export const jpBrowserProviders: Record<BrowserSource, BrowserProvider> = {
  munet: munetProvider,
  rin: rinProvider,
  otogame: otogameProvider,
};
