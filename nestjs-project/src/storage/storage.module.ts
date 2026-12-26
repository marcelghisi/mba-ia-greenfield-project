import { S3Client } from '@aws-sdk/client-s3';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import {
  STORAGE_INTERNAL_CLIENT,
  STORAGE_PUBLIC_CLIENT,
  STORAGE_TIMEOUTS_MS,
} from './storage.constants';
import { StorageService } from './storage.service';

type StorageConfig = ConfigType<typeof storageConfig>;

function createClient(config: StorageConfig, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: true,
    // why: the default adds a CRC32 to signed part URLs, which the browser
    // would have to compute for every part.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    requestHandler: {
      connectionTimeout: STORAGE_TIMEOUTS_MS.CONNECTION,
      requestTimeout: STORAGE_TIMEOUTS_MS.REQUEST,
      throwOnRequestTimeout: true,
    },
  });
}

@Module({
  providers: [
    {
      provide: STORAGE_INTERNAL_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: StorageConfig) =>
        createClient(config, config.endpoint),
    },
    {
      provide: STORAGE_PUBLIC_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: StorageConfig) =>
        createClient(config, config.publicEndpoint),
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
