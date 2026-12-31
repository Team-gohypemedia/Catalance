import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  CHAT_FILE_MAX_BYTES,
  buildScopedContent,
  checkChatFile,
  describeFileKind,
  formatFileSize,
  isAllowedChatFileType,
  isAttachmentEchoed,
  isImageAttachment,
  readMessageAttachment,
  safeHttpUrl,
  sendProjectMessage,
  toAttachmentPayload,
  uploadChatFile,
} from "../../../modules/project-manager/services/pm-files-api.js";

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe("formatFileSize", () => {
  it("reads bytes, KB and MB", () => {
    assert.equal(formatFileSize(512), "512 B");
    assert.equal(formatFileSize(2048), "2 KB");
    assert.equal(formatFileSize(2.4 * 1024 * 1024), "2.4 MB");
    assert.equal(formatFileSize(25 * 1024 * 1024), "25 MB");
  });

  it("gives nothing for a missing or bad size", () => {
    assert.equal(formatFileSize(null), "");
    assert.equal(formatFileSize(undefined), "");
    assert.equal(formatFileSize("abc"), "");
    assert.equal(formatFileSize(-5), "");
  });
});

describe("safeHttpUrl", () => {
  it("keeps http and https links only", () => {
    assert.equal(safeHttpUrl("https://catalance.in/api/images/chat/a.png"), "https://catalance.in/api/images/chat/a.png");
    assert.equal(safeHttpUrl(" http://localhost:5000/x.pdf "), "http://localhost:5000/x.pdf");
    assert.equal(safeHttpUrl("javascript:alert(1)"), "");
    assert.equal(safeHttpUrl("data:image/png;base64,AAAA"), "");
    assert.equal(safeHttpUrl("/api/images/chat/a.png"), "");
    assert.equal(safeHttpUrl(null), "");
  });
});

describe("checkChatFile (the server's chatUpload limits)", () => {
  it("takes images, PDF, Word, text and ZIP up to 25 MB", () => {
    for (const type of [
      "image/png",
      "image/jpeg",
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
      "application/zip",
      "application/x-zip-compressed",
    ]) {
      assert.equal(checkChatFile({ name: "f", type, size: 10 }).ok, true, type);
    }
    assert.equal(checkChatFile({ name: "big.pdf", type: "application/pdf", size: CHAT_FILE_MAX_BYTES }).ok, true);
  });

  it("refuses a file over 25 MB, with its size in the message", () => {
    const result = checkChatFile({ name: "video.zip", type: "application/zip", size: CHAT_FILE_MAX_BYTES + 1 });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "size");
    assert.match(result.message, /video\.zip is 25 MB\. Files can be up to 25 MB\./);
  });

  it("refuses other types, and a file with no type", () => {
    assert.equal(checkChatFile({ name: "a.exe", type: "application/x-msdownload", size: 1 }).reason, "type");
    assert.equal(checkChatFile({ name: "a.xlsx", type: "application/vnd.ms-excel", size: 1 }).reason, "type");
    assert.equal(checkChatFile({ name: "a", type: "", size: 1 }).reason, "type");
    assert.equal(checkChatFile(null).reason, "missing");
    assert.equal(isAllowedChatFileType("text/plain;charset=utf-8"), true);
    assert.equal(isAllowedChatFileType("text/html"), false);
  });
});

describe("isImageAttachment and describeFileKind", () => {
  it("shows jpg, png, webp and gif as pictures", () => {
    assert.equal(isImageAttachment({ type: "image/png" }), true);
    assert.equal(isImageAttachment({ mimeType: "image/webp" }), true);
    assert.equal(isImageAttachment({ type: "image/gif" }), true);
    assert.equal(isImageAttachment({ type: "image/jpeg" }), true);
    assert.equal(isImageAttachment({ type: "image/svg+xml" }), false);
    assert.equal(isImageAttachment({ type: "image/tiff", name: "scan.png" }), false);
    assert.equal(isImageAttachment({ name: "photo.JPG" }), true);
    assert.equal(isImageAttachment({ url: "https://x.in/api/images/chat/1.webp" }), true);
    assert.equal(isImageAttachment({ type: "application/pdf", name: "a.pdf" }), false);
    assert.equal(isImageAttachment(null), false);
  });

  it("names the kind of a file", () => {
    assert.equal(describeFileKind({ type: "application/pdf" }), "PDF");
    assert.equal(describeFileKind({ name: "brief.docx" }), "Word");
    assert.equal(describeFileKind({ mimeType: "text/plain" }), "Text");
    assert.equal(describeFileKind({ type: "application/x-zip-compressed" }), "ZIP");
    assert.equal(describeFileKind({ type: "image/tiff" }), "Image");
    assert.equal(describeFileKind({}), "File");
  });
});

describe("readMessageAttachment", () => {
  it("reads the chat shape { url, name, size, type } and the PM shape with mimeType", () => {
    assert.deepEqual(
      readMessageAttachment({ attachment: { url: "https://x.in/a.png", name: "a.png", size: 2048, type: "image/png" } }),
      { url: "https://x.in/a.png", name: "a.png", mimeType: "image/png", size: 2048, isImage: true }
    );
    assert.deepEqual(
      readMessageAttachment({ attachment: { url: "https://x.in/b.pdf", name: "b.pdf", mimeType: "application/pdf" } }),
      { url: "https://x.in/b.pdf", name: "b.pdf", mimeType: "application/pdf", size: null, isImage: false }
    );
  });

  it("drops a file whose link is not http(s), and messages with none", () => {
    assert.equal(readMessageAttachment({ attachment: { url: "javascript:alert(1)", name: "x" } }), null);
    assert.equal(readMessageAttachment({ attachment: { name: "no link" } }), null);
    assert.equal(readMessageAttachment({ attachment: null }), null);
    assert.equal(readMessageAttachment({}), null);
  });
});

describe("toAttachmentPayload", () => {
  it("turns the upload answer into { url, name, mimeType, size }", () => {
    assert.deepEqual(
      toAttachmentPayload(
        { data: { url: "https://x.in/api/images/chat/u.pdf", key: "chat/u.pdf", name: "brief.pdf", size: 900, type: "application/pdf" } },
        { name: "other.pdf", size: 1, type: "text/plain" }
      ),
      { url: "https://x.in/api/images/chat/u.pdf", name: "brief.pdf", mimeType: "application/pdf", size: 900 }
    );
  });

  it("falls back to the picked file's name, type and size, and throws without a link", () => {
    assert.deepEqual(toAttachmentPayload({ url: "https://x.in/f" }, { name: "f.txt", size: 3, type: "text/plain" }), {
      url: "https://x.in/f",
      name: "f.txt",
      mimeType: "text/plain",
      size: 3,
    });
    assert.throws(() => toAttachmentPayload({ data: { url: "ftp://x" } }), /did not return a link/);
  });
});

describe("buildScopedContent", () => {
  it("adds the same [SCOPE:...] tag the page sends today", () => {
    assert.equal(buildScopedContent("Hello", "BOTH"), "[SCOPE:BOTH] Hello");
    assert.equal(buildScopedContent("  Hi  ", "client"), "[SCOPE:CLIENT] Hi");
    assert.equal(buildScopedContent("Hi", "FREELANCER"), "[SCOPE:FREELANCER] Hi");
    assert.equal(buildScopedContent("Hi", "nobody"), "[SCOPE:BOTH] Hi");
    assert.equal(buildScopedContent("", "CLIENT"), "[SCOPE:CLIENT]");
  });
});

describe("uploadChatFile", () => {
  it("posts the file as multipart field 'file' to /upload/chat and returns the attachment", async () => {
    const calls = [];
    const authFetch = async (path, options) => {
      calls.push({ path, options });
      return jsonResponse(200, { data: { url: "https://x.in/api/images/chat/1.png", name: "logo.png", size: 4, type: "image/png" } });
    };
    const file = new File([new Uint8Array([1, 2, 3, 4])], "logo.png", { type: "image/png" });
    const result = await uploadChatFile(authFetch, file);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, "/upload/chat");
    assert.equal(calls[0].options.method, "POST");
    assert.ok(calls[0].options.body instanceof FormData);
    assert.equal(calls[0].options.body.get("file").name, "logo.png");
    // No JSON Content-Type: the browser sets the multipart boundary.
    assert.equal(calls[0].options.headers, undefined);
    assert.deepEqual(result, { url: "https://x.in/api/images/chat/1.png", name: "logo.png", mimeType: "image/png", size: 4 });
  });

  it("checks the file before sending and passes the server's error on", async () => {
    let called = false;
    const never = async () => {
      called = true;
      return jsonResponse(200, {});
    };
    await assert.rejects(uploadChatFile(never, new File(["x"], "a.exe", { type: "application/x-msdownload" })), /cannot be sent/);
    assert.equal(called, false);

    const refuses = async () => jsonResponse(400, { message: "File type not allowed. Allowed: images, PDF, Word, text, ZIP" });
    await assert.rejects(uploadChatFile(refuses, new File(["x"], "a.txt", { type: "text/plain" })), (error) => {
      assert.equal(error.status, 400);
      assert.match(error.message, /File type not allowed/);
      return true;
    });
  });
});

describe("sendProjectMessage", () => {
  it("sends today's body plus the attachment and sees the echo", async () => {
    const calls = [];
    const attachment = { url: "https://x.in/a.pdf", name: "a.pdf", mimeType: "application/pdf", size: 10 };
    const authFetch = async (path, options) => {
      calls.push({ path, options });
      return jsonResponse(201, { data: { id: "m1", content: "[SCOPE:CLIENT] See this", attachment } });
    };
    const result = await sendProjectMessage(authFetch, "p1", { content: "See this", attachment, scope: "CLIENT" });

    assert.equal(calls[0].path, "/pm/projects/p1/messages");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(calls[0].options.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0].options.body), { content: "[SCOPE:CLIENT] See this", attachment });
    assert.equal(result.message.id, "m1");
    assert.equal(result.attachmentSaved, true);
  });

  it("sends only { content } without a file, as pmApi.sendProjectMessage does", async () => {
    let body = null;
    const authFetch = async (_path, options) => {
      body = JSON.parse(options.body);
      return jsonResponse(201, { data: { id: "m2" } });
    };
    const result = await sendProjectMessage(authFetch, "p1", { content: "Hi", scope: "BOTH" });
    assert.deepEqual(body, { content: "[SCOPE:BOTH] Hi" });
    assert.equal(result.attachmentSaved, true);
  });

  it("says when the server dropped the file, and rejects a refusal with its status", async () => {
    const attachment = { url: "https://x.in/a.png", name: "a.png", mimeType: "image/png", size: 1 };
    const ignores = async () => jsonResponse(201, { data: { id: "m3", content: "[SCOPE:BOTH] Hi" } });
    const result = await sendProjectMessage(ignores, "p1", { content: "Hi", attachment });
    assert.equal(result.attachmentSaved, false);

    const refuses = async () => jsonResponse(400, { message: "Message content is required." });
    await assert.rejects(sendProjectMessage(refuses, "p1", { content: "", attachment }), (error) => {
      assert.equal(error.status, 400);
      assert.equal(error.message, "Message content is required.");
      return true;
    });
  });

  it("isAttachmentEchoed needs an echoed http(s) link", () => {
    const sent = { url: "https://x.in/a.png" };
    assert.equal(isAttachmentEchoed({ attachment: { url: "https://x.in/a.png" } }, sent), true);
    assert.equal(isAttachmentEchoed({ attachment: { url: "" } }, sent), false);
    assert.equal(isAttachmentEchoed({}, sent), false);
    assert.equal(isAttachmentEchoed({}, null), true);
  });
});
