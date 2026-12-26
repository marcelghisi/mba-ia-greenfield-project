import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import type { Response } from 'express';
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
  @ApiResponse({
    status: 401,
    description: 'Invalid or expired access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready for someone other than its owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async findOne(
    @Param('publicId') publicId: string,
    @CurrentUser() user: JwtPayload | undefined,
  ): Promise<VideoResponseDto> {
    return this.videosService.findReadable(publicId, user?.sub);
  }

  @Get(':publicId/stream')
  @OptionalAuth()
  @VideoThrottle(120)
  @HttpCode(HttpStatus.FOUND)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Watch a video',
    description:
      'Redirects to a temporary storage URL, valid for 6 hours. The storage answers Range requests, so the player fetches only what it needs.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the video file',
    headers: {
      Location: { description: 'Temporary URL', schema: { type: 'string' } },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid or expired access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready for someone other than its owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The owner asked for a video that is not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(
    @Param('publicId') publicId: string,
    @CurrentUser() user: JwtPayload | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const url = await this.videosService.getPlaybackUrl(publicId, user?.sub);
    response.setHeader('Location', url);
  }

  @Get(':publicId/download')
  @OptionalAuth()
  @VideoThrottle(60)
  @HttpCode(HttpStatus.FOUND)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a temporary storage URL, valid for 1 hour, that delivers the file as an attachment with its original name.',
  })
  @ApiResponse({
    status: 302,
    description: 'Redirect to the file as an attachment',
    headers: {
      Location: { description: 'Temporary URL', schema: { type: 'string' } },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Invalid or expired access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description:
      'Video not found, or not ready for someone other than its owner',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The owner asked for a video that is not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @Param('publicId') publicId: string,
    @CurrentUser() user: JwtPayload | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const url = await this.videosService.getDownloadUrl(publicId, user?.sub);
    response.setHeader('Location', url);
  }
}
