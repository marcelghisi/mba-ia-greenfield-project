export class SignedPartDto {
  part_number: number;

  /** Send the part with PUT straight to this address. */
  url: string;
}

export class SignPartsResponseDto {
  parts: SignedPartDto[];

  /** Lifetime of the URLs, in seconds. */
  expires_in: number;
}
