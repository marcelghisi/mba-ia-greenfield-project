import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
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
import { CompleteUploadResponseDto } from './dto/complete-upload-response.dto';
import { ListPartsResponseDto } from './dto/list-parts-response.dto';
import { SignPartsResponseDto } from './dto/sign-parts-response.dto';
import { SignPartsDto } from './dto/sign-parts.dto';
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
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'User does not have a channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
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

  @Post(':publicId/upload/part-urls')
  @HttpCode(HttpStatus.OK)
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'Sign upload URLs for a batch of parts',
    description:
      'Returns one temporary PUT URL per requested part, up to 100 per call. Ask again for a part whose URL expired.',
  })
  @ApiResponse({
    status: 200,
    description: 'Signed URLs',
    type: SignPartsResponseDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number out of range',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video has no upload in progress',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: SignPartsDto,
  ): Promise<SignPartsResponseDto> {
    return this.videoUploadService.signParts(
      user.sub,
      publicId,
      dto.part_numbers,
    );
  }

  @Get(':publicId/upload/parts')
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'List the parts already received',
    description:
      'Tells which parts reached the storage, so an interrupted upload can resume with only the missing ones.',
  })
  @ApiResponse({
    status: 200,
    description: 'Received parts',
    type: ListPartsResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video has no upload in progress',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async listParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<ListPartsResponseDto> {
    return this.videoUploadService.listParts(user.sub, publicId);
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Checks the parts in the storage, joins them and queues the video for processing. Repeating the call is safe and returns the current status.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload accepted for processing',
    type: CompleteUploadResponseDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Parts are missing, or there is no upload in progress',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async complete(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<CompleteUploadResponseDto> {
    return this.videoUploadService.complete(user.sub, publicId);
  }

  @Delete(':publicId/upload')
  @HttpCode(HttpStatus.NO_CONTENT)
  @VideoThrottle(60)
  @ApiOperation({
    summary: 'Cancel the upload',
    description:
      'Discards the draft and every part already sent. Only possible before the upload is completed.',
  })
  @ApiResponse({ status: 204, description: 'Upload cancelled' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found or owned by another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'Video has no upload in progress',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 429,
    description: 'Too many requests',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 503,
    description: 'Storage unavailable',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async abort(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<void> {
    return this.videoUploadService.abort(user.sub, publicId);
  }
}
