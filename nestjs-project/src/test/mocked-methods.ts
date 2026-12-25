// why: jest.Mocked<T> intersects with T, so its members still count as class
// methods and trip @typescript-eslint/unbound-method inside expect(). Exclude
// makes the mapped type non-homomorphic, turning them into plain properties.
export type MockedMethods<T> = {
  [K in Exclude<keyof T, never>]: T[K] extends (...args: infer A) => infer R
    ? jest.Mock<R, A>
    : T[K];
};
