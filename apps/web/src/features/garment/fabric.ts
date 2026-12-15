import type { Style } from "../../../../../packages/garment/src/styles";
import { useMemo, useState, useEffect } from "react";
import samples from "../../../../../data/garments/tiles.json";
import { palettes } from "../../../../../packages/garment/src/palettes";
import {
  layout,
  matching,
  aligned,
  type Mapping,
  type TileSet,
} from "../../../../../packages/garment/src/layout";
import type { Skirt } from "../../../../../packages/garment/src/pleat";
export { palettes, samples };

export function useFabric(
  params: Skirt,
  style: Style,
  color: number,
  repeat: number,
  map: Mapping = matching,
  placement = aligned,
  tiles: TileSet = samples[color],
) {
  const sheet = useMemo(
    () => layout(params, style, palettes[color], repeat, tiles, map, placement),
    [params, style, color, repeat, map, placement, tiles],
  );
  const [render, setRender] = useState<{
    sheet: typeof sheet;
    canvas?: HTMLCanvasElement;
  }>();
  useEffect(() => {
    let disposed = false;
    const url = URL.createObjectURL(
      new Blob([sheet.svg], { type: "image/svg+xml" }),
    );
    const image = new Image();
    image.src = url;
    image
      .decode()
      .then(() => {
        if (disposed) return;
        const canvas = document.createElement("canvas");
        canvas.width = sheet.w * 2;
        canvas.height = sheet.h * 2;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw Error("无法生成贴图");
        ctx.drawImage(image, 0, 0);
        setRender({ sheet, canvas });
      })
      .catch(() => {
        if (!disposed) setRender({ sheet });
      })
      .finally(() => URL.revokeObjectURL(url));
    return () => {
      disposed = true;
    };
  }, [sheet]);
  return {
    sheet,
    cloth: render?.sheet === sheet ? render.canvas : undefined,
    error: render?.sheet === sheet && !render.canvas,
  };
}
