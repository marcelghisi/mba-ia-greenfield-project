import { Module } from '@nestjs/common';
import {
  DEFAULT_MEDIA_COMMAND_TIMEOUT_MS,
  MEDIA_COMMAND_TIMEOUT_MS,
} from './media.constants';
import { MediaService } from './media.service';

@Module({
  providers: [
    {
      provide: MEDIA_COMMAND_TIMEOUT_MS,
      useValue: DEFAULT_MEDIA_COMMAND_TIMEOUT_MS,
    },
    MediaService,
  ],
  exports: [MediaService],
})
export class MediaModule {}
