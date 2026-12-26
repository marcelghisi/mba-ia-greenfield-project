import { VideoStatus } from '../entities/video.entity';

export class StartUploadResponseDto {
  /** @example 'dQw4w9WgXcQ' */
  public_id: string;

  /** Unique address of the video. */
  url: string;

  title: string;

  status: VideoStatus;

  /** Size of every part except the last one. */
  part_size_bytes: number;

  part_count: number;

  /** An unfinished upload is discarded after this moment. */
  upload_expires_at: Date;
}
