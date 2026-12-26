import { VideoStatus } from '../entities/video.entity';

export class VideoResponseDto {
  /** @example 'dQw4w9WgXcQ' */
  public_id: string;

  /** Unique address of the video. */
  url: string;

  title: string;

  status: VideoStatus;

  /** Why the processing failed; only the owner ever sees a value. */
  failure_reason: string | null;

  size_bytes: number;

  duration_seconds: number | null;

  width: number | null;

  height: number | null;

  /** Temporary address, valid for 1 hour; null until the video is ready. */
  thumbnail_url: string | null;

  created_at: Date;
}
