import { expect, test } from "bun:test";
import { attachmentUploadUrl, attachmentUrl, chatFileUrl, previewUrl } from "./panes-url";

test("the attachment urls keep the pane id and the saved name in single segments", () => {
  const upload = new URL(attachmentUploadUrl("w1:p2"), "http://localhost");
  expect(upload.pathname).toBe("/api/panes/w1%3Ap2/attachments");

  expect(attachmentUrl("w1:p2", "pasted-20261103-120000.png")).toBe(
    "/api/panes/w1%3Ap2/attachments/pasted-20261103-120000.png",
  );
  // 名前に区切りが入っても 1 セグメントのまま送る。
  expect(new URL(attachmentUrl("w1:p2", "../x.png"), "http://localhost").pathname).toBe(
    "/api/panes/w1%3Ap2/attachments/..%2Fx.png",
  );
});

test("a preview url keeps the root and the path separators", () => {
  expect(previewUrl("w1:p2", { name: "docs/モック.html", root: 1 })).toBe(
    `/api/panes/w1%3Ap2/preview/1/docs/${encodeURIComponent("モック.html")}`,
  );
  // 区切りは残す。相対参照がそのまま効く。
  expect(previewUrl("w1:p1", { name: "preview/index.html", root: 0 })).toBe(
    "/api/panes/w1%3Ap1/preview/0/preview/index.html",
  );
});

test("an image url carries the root, relative path and version", () => {
  expect(
    chatFileUrl("w1:p2", {
      name: "docs/モック.png",
      version: "1767225600000-12",
      kind: "image",
      root: 0,
    }),
  ).toBe(
    `/api/panes/w1%3Ap2/files?root=0&path=${encodeURIComponent("docs/モック.png")}&v=1767225600000-12`,
  );
  // 追加根の画像も同じ URL の形で、根の番号だけが変わる。
  expect(chatFileUrl("w1:p1", { name: "mock.png", version: "1-2", kind: "image", root: 1 })).toBe(
    "/api/panes/w1%3Ap1/files?root=1&path=mock.png&v=1-2",
  );
  // 区切りの入った名前も、クエリの 1 値として送る。
  expect(chatFileUrl("w1:p1", { name: "../x.png", version: "1-2", kind: "image", root: 0 })).toBe(
    "/api/panes/w1%3Ap1/files?root=0&path=..%2Fx.png&v=1-2",
  );
});
