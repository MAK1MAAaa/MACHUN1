import { useEffect, useRef, useState } from "react";
import { createDownloadResource, type DownloadResource } from "../../platform/fileDelivery";
import type { GeneratedImage } from "./types";

interface ImagePreview<Mode> {
  file: DownloadResource;
  mode: Mode;
  missingCovers: number;
}

export function useImageExport<Mode extends string>() {
  const [pending, setPending] = useState<Mode | null>(null);
  const [preview, setPreview] = useState<ImagePreview<Mode> | null>(null);
  const active = useRef<symbol | null>(null);
  const resource = useRef<DownloadResource | null>(null);

  useEffect(() => () => {
    active.current = null;
    resource.current?.dispose();
    resource.current = null;
  }, []);

  function close() {
    resource.current?.dispose();
    resource.current = null;
    setPreview(null);
  }

  async function generate(mode: Mode, render: () => Promise<GeneratedImage>) {
    // Guard consecutive clicks before React renders, and discard results after unmount.
    if (active.current) return;
    const request = Symbol();
    active.current = request;
    setPending(mode);
    try {
      const { blob, filename, missingCovers } = await render();
      if (active.current !== request) return;
      const file = createDownloadResource(blob, filename);
      resource.current?.dispose();
      resource.current = file;
      const next = { file, mode, missingCovers };
      setPreview(next);
      return next;
    } catch (error) {
      if (active.current === request) throw error;
    } finally {
      if (active.current === request) {
        active.current = null;
        setPending(null);
      }
    }
  }

  return { pending, preview, generate, close };
}
