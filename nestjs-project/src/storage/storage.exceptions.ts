import { DomainException } from '../common/exceptions/domain.exception';

export class StorageUnavailableException extends DomainException {
  constructor() {
    super('STORAGE_UNAVAILABLE', 503, 'Storage is temporarily unavailable');
  }
}

// why: not a DomainException, because only the caller knows whether a missing
// upload is a conflict, an already completed upload or nothing to clean up.
export class MultipartUploadNotFoundError extends Error {
  constructor() {
    super('Multipart upload does not exist in the storage');
    this.name = MultipartUploadNotFoundError.name;
  }
}
