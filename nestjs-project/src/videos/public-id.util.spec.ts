import { generatePublicId } from './public-id.util';

describe('generatePublicId', () => {
  it('should return 11 characters of the base64url alphabet', () => {
    const ids = Array.from({ length: 500 }, generatePublicId);

    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});
