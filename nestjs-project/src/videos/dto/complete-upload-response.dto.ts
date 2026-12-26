import { VideoStatus } from '../entities/video.entity';

export class CompleteUploadResponseDto {
  public_id: string;

  /** Current status, also when the upload had already been completed. */
  status: VideoStatus;
}
