import {Picture} from './mapPainter';

/** Paints a picture onto a canvas of its size. */
export function drawPicture(canvas: HTMLCanvasElement, picture: Picture): void {
  canvas.style.imageRendering = picture.smooth ? 'auto' : '';
  canvas.width = picture.width;
  canvas.height = picture.height;
  canvas.getContext('2d')?.putImageData(new ImageData(picture.pixels, picture.width, picture.height), 0, 0);
}

/** A picture at half its size, for where it is shown small. */
export function halved({ width, height, pixels, smooth }: Picture): Picture {
  const half = { width: width >> 1, height: height >> 1, pixels: new Uint8ClampedArray(width * height), smooth }, row = 4 * width, to = half.pixels;
  for (let y = 0, out = 0; y < half.height; y++) {
    for (let at = 2 * y * row, end = at + row; at < end; at += 8) {
      for (let part = at; part < at + 4; part++) to[out++] = (pixels[part] + pixels[part + 4] + pixels[part + row] + pixels[part + row + 4]) / 4;
    }
  }
  return half;
}

/** A picture as an image address, each of its pixels so many wide and high. */
export function pictureUrl(picture: Picture, zoom = 1): string {
  const canvas = document.createElement('canvas');
  drawPicture(canvas, picture);
  if (zoom === 1) return canvas.toDataURL();
  const large = document.createElement('canvas');
  large.width = zoom * picture.width;
  large.height = zoom * picture.height;
  const ctx = large.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(canvas, 0, 0, large.width, large.height);
  }
  return large.toDataURL();
}
