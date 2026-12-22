// 用 lite 入口：和主入口生成的图一样，只是不带样式文件校验，体积少一半
import { Avatar, Style } from "@dicebear/core/lite";
import shapeFace from "@dicebear/styles/shape-face.json";

const style = new Style(shapeFace);
const cache = new Map<string, string>();

/** 没有自定义头像时的兜底图（DiceBear Shape Face，CC0）：同一个名字每次都得到同一张脸。在本地生成，名字不发给第三方 */
export function defaultAvatar(name: string): string {
  const seed = name.trim();
  let uri = cache.get(seed);
  if (!uri) {
    const svg = new Avatar(style, { seed }).toString().replace(/<!--[^]*?-->|<metadata[^]*?<\/metadata>/g, "");
    uri = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    cache.set(seed, uri);
  }
  return uri;
}
