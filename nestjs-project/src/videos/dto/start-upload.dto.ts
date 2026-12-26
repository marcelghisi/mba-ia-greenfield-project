import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  Min,
} from 'class-validator';
import {
  ACCEPTED_CONTENT_TYPES,
  MAX_VIDEO_SIZE_BYTES,
} from '../videos.constants';

export class StartUploadDto {
  /** @example 'minhas-ferias.mp4' */
  @IsString()
  @Length(1, 255)
  filename: string;

  /** @example 'video/mp4' */
  @IsIn(ACCEPTED_CONTENT_TYPES)
  content_type: string;

  /** @example 20971520 */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size_bytes: number;

  /** Defaults to the filename without its extension. */
  @IsOptional()
  @IsString()
  @Length(1, 255)
  title?: string;
}
