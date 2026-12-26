import { Body, Controller, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { VideoThrottle } from '../common/throttling/video-throttle.decorator';
import { StartUploadResponseDto } from './dto/start-upload-response.dto';
import { StartUploadDto } from './dto/start-upload.dto';
import { VideoUploadService } from './video-upload.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Controller('videos')
export class VideoUploadsController {
  constructor(private readonly videoUploadService: VideoUploadService) {}

  @Post()
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      'Creates the video as a draft, with its unique URL, and opens a multipart upload. The file itself is sent straight to the storage.',
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload opened',
    type: StartUploadResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({ status: 401, description: 'Missing or invalid access token' })
  @ApiResponse({
    status: 404,
    description: 'User does not have a channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable; no draft is kept',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async start(
    @CurrentUser() user: JwtPayload,
    @Body() dto: StartUploadDto,
  ): Promise<StartUploadResponseDto> {
    return this.videoUploadService.start(user.sub, dto);
  }
}
