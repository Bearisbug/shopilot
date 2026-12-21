// 助手回答的 Markdown：站内链接才可点、外链和图片只留文字、HTML 当文字；还在写时末尾会变样的部分先压住。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Answer, isInternal } from "./answer";
import { blocks, prepare } from "./answer-markdown";

const html = (text: string) => renderToStaticMarkup(createElement(Answer, { text })).replace(/<style[\s\S]*?<\/style>/, "");

describe("助手回答的渲染", () => {
  it("站内链接可点，外部链接、协议相对地址只显示文字", () => {
    const out = html("[订单 VD1](/orders?order=1) [外链](https://evil.com) [伪站内](//evil.com) https://bare.com");
    expect(out).toContain('<a class="font-medium text-(--semantic-color-text-link) underline-offset-2 hover:underline" href="/orders?order=1">订单 VD1</a>');
    expect(out.match(/<a /g)).toHaveLength(1);
    expect(out).toContain("外链");
    expect(out).toContain("https://bare.com");
    expect(out).not.toContain("evil.com");
    expect(isInternal("/voc")).toBe(true);
    expect(isInternal("//evil.com")).toBe(false);
    expect(isInternal("/\\evil.com")).toBe(false);
    expect(isInternal("javascript:alert(1)")).toBe(false);
  });

  it("图片只留说明文字，原始 HTML 当文字显示", () => {
    const out = html('![商品图](https://x.test/a.png) <img src=x onerror="alert(1)"> <b>粗</b>');
    expect(out).not.toMatch(/<img|<b>/);
    expect(out).toContain("商品图");
    expect(out).toContain("&lt;b&gt;粗&lt;/b&gt;");
  });

  it("引用块、代码块（带复制）、表格、嵌套列表、分隔线、斜体都按格式渲染", () => {
    const out = html("> 您好\n\n```\n草稿正文\n```\n\n| 单号 | 状态 |\n|---|---|\n| VD1 | 待发货 |\n\n1. 一\n   - 嵌套\n\n---\n\n*重点*");
    expect(out).toContain("<blockquote");
    expect(out).toContain("<code>草稿正文</code>");
    expect(out).toContain("复制");
    expect(out).toMatch(/<table[\s\S]*<th[^>]*>单号<\/th>[\s\S]*<td[^>]*>VD1<\/td>/);
    expect(out).toMatch(/<ol[^>]*>\s*<li[^>]*>一\s*<ul/);
    expect(out).toContain("<hr");
    expect(out).toContain('<em><span class="ai-md__dots">重点</span></em>');
  });
});

describe("还在写时压住末尾", () => {
  it("没写完的围栏、标题、列表记号、行尾强调记号先不显示", () => {
    expect(prepare("前文\n``", true)).toBe("前文\n");
    expect(prepare("前文\n##", true)).toBe("前文\n");
    expect(prepare("前文\n-", true)).toBe("前文\n");
    expect(prepare("这是**", true)).toBe("这是");
    expect(prepare("见 [", true)).toBe("见 ");
  });

  it("表格等表头下的横线写完才显示；写完的回答原样给出", () => {
    expect(prepare("说明\n\n| 单号 | 状态 |\n|--", true)).toBe("说明\n\n");
    expect(prepare("| 单号 | 状态 |\n|---|---|\n| VD1", true)).toBe("| 单号 | 状态 |\n|---|---|\n| VD1");
    expect(prepare("这是**", false)).toBe("这是**");
  });

  it("代码块里的收尾围栏写到一半先压住", () => {
    expect(prepare("```\n草稿\n``", true)).toBe("```\n草稿\n");
  });

  it("链接定义补到用到它的块后面", () => {
    const out = blocks("见 [订单][a]\n\n别的段\n\n[a]: /orders");
    expect(out[0]).toContain("[a]: /orders");
    expect(out.some((b) => b.startsWith("别的段") && b.includes("[a]:"))).toBe(false);
  });
});
