// Подключается к серверу через `node --import`: сдвигает его часы вперёд на T3_E2E_CLOCK_SHIFT_DAYS дней.
const RealDate = Date;
const shiftMs = Number(process.env.T3_E2E_CLOCK_SHIFT_DAYS) * 24 * 60 * 60 * 1000;

globalThis.Date = class extends RealDate {
  constructor(...args) {
    super(...(args.length === 0 ? [RealDate.now() + shiftMs] : args));
  }
  static now() {
    return RealDate.now() + shiftMs;
  }
};
