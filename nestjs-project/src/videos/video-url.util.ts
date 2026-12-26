/** Unique address of a video, built from its public_id. */
export function buildVideoUrl(appUrl: string, publicId: string): string {
  return `${appUrl}/videos/${publicId}`;
}
