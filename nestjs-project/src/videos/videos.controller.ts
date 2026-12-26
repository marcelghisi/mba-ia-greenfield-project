import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { OptionalAuth } from '../auth/decorators/optional-auth.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { VideoThrottle } from '../common/throttling/video-throttle.decorator';
import { VideoResponseDto } from './dto/video-response.dto';
import { VideosService } from './videos.service';

@ApiTags('videos')
@ApiBearerAuth('access-token')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Get(':publicId')
  @OptionalAuth()
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Anyone can read a ready video. The access token is optional and lets the owner follow the video in any status.',
  })
  @ApiResponse({
    status: 200,
    description: 'Video details',
    type: VideoResponseDto,
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired access token' })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready for someone other than its owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({ status: 429, description: 'Too many requests' })
  async findOne(
    @Param('publicId') publicId: string,
    @CurrentUser() user: JwtPayload | undefined,
  ): Promise<VideoResponseDto> {
    return this.videosService.findReadable(publicId, user?.sub);
  }
}
