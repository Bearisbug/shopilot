// 用 lite 入口：和主入口生成的图一样，只是不带样式文件校验，体积少一半
import { Avatar, OptionsDescriptor, Style, type StyleDefinition } from "@dicebear/core/lite";
import shapeFace from "@dicebear/styles/shape-face.json";

type Look = { style: Style; options: Record<string, unknown> };
const DEFAULT: Look = { style: new Style(shapeFace), options: {} };
let look = DEFAULT;
const cache = new Map<string, string>();
const listeners = new Set<() => void>();

const draw = ({ style, options }: Look, seed: string) => `data:image/svg+xml,${encodeURIComponent(new Avatar(style, { ...options, seed }).toString().replace(/<!--[^]*?-->|<metadata[^]*?<\/metadata>/g, ""))}`;

/** 没有自定义头像时的兜底图（DiceBear，默认画风 Shape Face，CC0）：同一个名字每次都得到同一张脸。在本地生成，名字不发给第三方 */
export function defaultAvatar(name: string): string {
  const seed = name.trim();
  let uri = cache.get(seed);
  if (!uri) cache.set(seed, (uri = draw(look, seed)));
  return uri;
}

export function subscribeAvatar(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** 换掉所有默认头像的画风；传 null 用回 Shape Face */
export function setAvatarSource(source: AvatarSource | null) {
  const next = source ?? DEFAULT;
  if (next === look) return;
  look = next;
  cache.clear();
  listeners.forEach((l) => l());
}

export type AvatarSource = Look & { name: string; license: string; ignored: string[] };

/**
 * 解析 DiceBear 的地址：画风取路径里的名字，其余查询参数是这个画风的选项，seed、size 由我们自己给。
 * 只读地址里的字，图仍在本地画，不请求这个地址。认不出画风时抛错，认不出的参数列在 ignored 里
 */
export async function readAvatarUrl(raw: string): Promise<AvatarSource> {
  const { isAvatarStyle, loadAvatarStyle } = await import("./avatar-styles");
  const url = URL.parse(raw.trim());
  if (!url || !/(^|\.)dicebear\.com$/.test(url.hostname)) throw new Error("要填 DiceBear 的地址，如 https://api.dicebear.com/11.x/lorelei/svg");
  const name = url.pathname.split("/").find(isAvatarStyle);
  if (!name) throw new Error("地址里没有认得的画风名");
  const definition: StyleDefinition = await loadAvatarStyle(name);
  const style = new Style(definition);
  const fields = new OptionsDescriptor(style).toJSON();
  const options: Record<string, unknown> = {};
  const ignored: string[] = [];
  for (const [param, value] of url.searchParams) {
    if (param === "seed" || param === "size") continue;
    // 9.x 的部件参数没有 Variant 后缀，如 eyes=variant01
    const key = Object.hasOwn(fields, param) ? param : `${param}Variant`;
    const parsed = Object.hasOwn(fields, key) ? readOption(fields[key], value) : undefined;
    if (parsed === undefined) ignored.push(param);
    else options[key] = parsed;
  }
  const source = { style, options, name, license: definition.meta?.license?.name ?? "未注明", ignored };
  draw(source, "test");
  return source;
}

function readOption(field: ReturnType<OptionsDescriptor["toJSON"]>[string], value: string): unknown {
  const parts = value.split(",").filter(Boolean);
  if (!parts.length) return undefined;
  switch (field.type) {
    case "boolean":
      return value === "true" || value === "1";
    case "number":
    case "range": {
      const n = parts.map(Number);
      return n.every((x) => x >= (field.min ?? -Infinity) && x <= (field.max ?? Infinity)) ? (n.length > 1 ? n : n[0]) : undefined;
    }
    case "color": {
      const colors = parts.map((c) => c.replace(/^#?/, "#"));
      return colors.every((c) => /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(c)) ? colors : undefined;
    }
    case "enum":
      return field.open || parts.every((p) => field.values.includes(p)) ? (field.list ? parts : parts[0]) : undefined;
    default:
      return field.list ? parts : value;
  }
}
