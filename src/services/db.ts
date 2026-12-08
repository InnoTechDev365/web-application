import Dexie, { type Table } from 'dexie';

/** The only currencies supported by ExpenseCoin. */
export type Currency = 'USD' | 'EUR' | 'ILS';

export type TransactionType = 'income' | 'expense';

export interface Transaction {
  id: string;
  amount: number;
  currency: Currency;
  type: TransactionType;
  description: string;
  category?: string;
  /** ISO 8601 date-time string representing when the transaction occurred. */
  date: string;
  /** ISO 8601 date-time string representing when this record was created. */
  createdAt: string;
  /** ISO 8601 date-time string representing when this record was last changed. */
  updatedAt: string;
}

export interface CurrencyCache {
  /** API base currency. ExpenseCoin always uses USD as its exchange-rate base. */
  baseCurrency: 'USD';
  rates: Record<Currency, number>;
  fetchedAt: number;
  expiresAt: number;
}

export interface LocalSetting {
  key: 'openRouterApiKey';
  value: string;
  updatedAt: string;
}

export class ExpenseCoinDatabaseError extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'ExpenseCoinDatabaseError';
  }
}

export class ExpenseCoinDB extends Dexie {
  transactions!: Table<Transaction, string>;
  currencyCache!: Table<CurrencyCache, 'USD'>;
  settings!: Table<LocalSetting, LocalSetting['key']>;

  constructor() {
    super('ExpenseCoinDB');

    this.version(1).stores({
      transactions: 'id, date, type, currency, category, createdAt',
      currencyCache: '&baseCurrency, expiresAt',
    });

    // Version 2 preserves every v1 record and adds indexes used by the UI.
    // Dexie executes this schema upgrade in IndexedDB's versionchange transaction.
    this.version(2).stores({
      transactions: 'id, date, type, currency, category, createdAt, updatedAt, [type+date], [currency+date]',
      currencyCache: '&baseCurrency, expiresAt',
    });

    this.version(3).stores({
      transactions: 'id, date, type, currency, category, createdAt, updatedAt, [type+date], [currency+date]',
      currencyCache: '&baseCurrency, expiresAt',
      settings: '&key, updatedAt',
    });

    this.on('versionchange', () => {
      // A newer tab is upgrading the schema. Closing prevents a blocked upgrade;
      // the current page can safely reopen the database on its next operation.
      this.close();
    });

    this.on('blocked', () => {
      console.warn('ExpenseCoin database upgrade is waiting for another tab to close.');
    });
  }
}

export const db = new ExpenseCoinDB();

function supportsIndexedDB(): boolean {
  return typeof globalThis.indexedDB !== 'undefined';
}

/** Opens the local database once before a service reads or writes application data. */
export async function openDatabase(): Promise<void> {
  if (!supportsIndexedDB()) {
    throw new ExpenseCoinDatabaseError('IndexedDB is not available in this browser.');
  }

  if (db.isOpen()) {
    return;
  }

  try {
    await db.open();
  } catch (error) {
    throw new ExpenseCoinDatabaseError('ExpenseCoin could not open local storage.', error);
  }
}

/** Clears all ExpenseCoin-managed records in one atomic IndexedDB transaction. */
export async function clearAllLocalData(): Promise<void> {
  await openDatabase();

  try {
    await db.transaction('rw', db.transactions, db.currencyCache, db.settings, async () => {
      await Promise.all([db.transactions.clear(), db.currencyCache.clear(), db.settings.clear()]);
    });
  } catch (error) {
    throw new ExpenseCoinDatabaseError('ExpenseCoin could not clear local storage.', error);
  }
}

export async function getOpenRouterApiKey(): Promise<string> {
  await openDatabase();
  return (await db.settings.get('openRouterApiKey'))?.value ?? '';
}

export async function saveOpenRouterApiKey(value: string): Promise<void> {
  await openDatabase();
  const key = value.trim();
  if (!key) {
    await db.settings.delete('openRouterApiKey');
    return;
  }
  await db.settings.put({ key: 'openRouterApiKey', value: key, updatedAt: new Date().toISOString() });
}
