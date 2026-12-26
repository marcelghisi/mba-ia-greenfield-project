export class UploadedPartDto {
  part_number: number;

  size_bytes: number;
}

export class ListPartsResponseDto {
  /** Size of every part except the last one. */
  part_size_bytes: number;

  part_count: number;

  /** Parts the storage already received; the others are still missing. */
  uploaded_parts: UploadedPartDto[];
}
