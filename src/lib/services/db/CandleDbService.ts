import BaseCRUD from "../../common/BaseCRUD";
import { ICandleDto, ICandleRow, CandleModel } from "../../../schema/Candle.schema";
import { readTransform } from "../../../utils/readTransform";
import { inject } from "../../core/di";
import { TYPES } from "../../core/types";
import { LoggerService } from "../base/LoggerService";
import CandleCacheService from "../cache/CandleCacheService";
import { CandleInterval } from "backtest-kit";

const EXCHANGE_NAME = "ccxt_binance";

export class CandleDbService extends BaseCRUD(CandleModel) {
  readonly loggerService = inject<LoggerService>(TYPES.loggerService);
  readonly candleCacheService = inject<CandleCacheService>(TYPES.candleCacheService);

  public create = async (dto: ICandleDto): Promise<ICandleRow> => {
    this.loggerService.log("candleDbService create", { dto });
    const filter = {
      symbol: dto.symbol,
      interval: dto.interval,
      timestamp: dto.timestamp,
    };
    const insertOnly = {
      exchangeName: EXCHANGE_NAME,
      open: dto.open,
      high: dto.high,
      low: dto.low,
      close: dto.close,
      volume: dto.volume,
    };
    const document = await CandleModel.findOneAndUpdate(
      filter,
      { $setOnInsert: insertOnly },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    const result = readTransform(document.toJSON()) as unknown as ICandleRow;
    await this.candleCacheService.setCandleId(result);
    return result;
  };

  public hasCandle = async (symbol: string, interval: CandleInterval, timestamp: number): Promise<boolean> => {
    this.loggerService.log("candleDbService hasCandle", { 
      symbol,
      interval,
      timestamp,
    });
    const hasInCache = await this.candleCacheService.hasCandleId(
      symbol,
      interval,
      EXCHANGE_NAME,
      timestamp,
    );
    if (hasInCache) {
      return true;
    }
    const hasInMongo = await this.findBySymbolIntervalTimestamp(symbol, interval, timestamp);
    if (hasInMongo) {
      return true;
    }
    return false;
  };

  public findBySymbolIntervalTimestamp = async (symbol: string, interval: CandleInterval, timestamp: number): Promise<ICandleRow | null> => {
    this.loggerService.log("candleDbService findBySymbolIntervalTimestamp", { symbol, interval, timestamp });
    const cachedId = await this.candleCacheService.getCandleId(symbol, interval, EXCHANGE_NAME, timestamp);
    if (cachedId) {
      const cached = await super.findByFilter({ _id: cachedId }) as ICandleRow | null;
      if (cached) {
        return cached;
      }
    }
    const result = await super.findByFilter({ symbol, interval, exchangeName: EXCHANGE_NAME, timestamp }) as ICandleRow | null;
    if (result) {
      await this.candleCacheService.setCandleId(result);
    }
    return result;
  };

  /**
   * Streams the candles of one (symbol, interval) whose timestamp lies in
   * `[sinceTimestamp, untilTimestamp)`, ascending. Backs
   * `IPersistCandleInstance.listCandlesData`: a mongoose cursor walks the unique
   * (exchangeName, symbol, interval, timestamp) index, so the range is never
   * materialized on the client side.
   */
  public async *iterateRange(
    symbol: string,
    interval: CandleInterval,
    sinceTimestamp: number,
    untilTimestamp: number,
  ): AsyncGenerator<ICandleRow> {
    this.loggerService.log("candleDbService iterateRange", { symbol, interval, sinceTimestamp, untilTimestamp });
    for await (const row of super.iterate(
      { symbol, interval, exchangeName: EXCHANGE_NAME, timestamp: { $gte: sinceTimestamp, $lt: untilTimestamp } },
      { timestamp: 1 },
    )) {
      yield row as ICandleRow;
    }
  }

}

export default CandleDbService;
