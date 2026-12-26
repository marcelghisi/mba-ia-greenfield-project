/**
 * Builds a download header that keeps the original name (RFC 6266).
 * hazard: the name comes from the user; raw quotes or line breaks would let it
 * change the header, so the plain form is reduced to safe ASCII and the exact
 * name travels percent-encoded.
 */
export function buildAttachmentDisposition(filename: string): string {
  const name = filename.replace(/\p{Cc}/gu, '_');
  const asciiName = name.replace(/[^ -~]|["\\%]/gu, '_');
  const encodedName = encodeURIComponent(name).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
}
