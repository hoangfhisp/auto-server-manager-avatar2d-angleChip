const dayjs = require('dayjs');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
const isoWeek = require('dayjs/plugin/isoWeek');
const customParseFormat = require('dayjs/plugin/customParseFormat');

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(isoWeek);
dayjs.extend(customParseFormat);

const VN_TZ = 'Asia/Ho_Chi_Minh';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * DateTime Utility (Shared Layer)
 * Standardizes Universal Coordinated Time (UTC / GMT+0) across Database & API Responses,
 * and provides Asia/Ho_Chi_Minh (UTC+7) boundary parsing & timeseries bucketing for BI.
 */
class DateTimeUtil {
  static get VN_TZ() {
    return VN_TZ;
  }

  /**
   * Get current UTC dayjs object
   */
  static now() {
    return dayjs.utc();
  }

  /**
   * Format date to UTC string (YYYY-MM-DD HH:mm:ss)
   * Suitable for MySQL DATETIME columns in UTC.
   */
  static formatDb(date = null) {
    const d = date ? dayjs.utc(date) : dayjs.utc();
    return d.format('YYYY-MM-DD HH:mm:ss');
  }

  /**
   * Format date to ISO-8601 string in UTC (ending with 'Z').
   * Suitable for API Response DTOs.
   * Example: "2026-10-12T05:55:10.000Z"
   */
  static formatIso(date = null) {
    if (!date) return null;
    return dayjs.utc(date).toISOString();
  }

  /**
   * Parse any input date to Date object in UTC
   */
  static toDate(date = null) {
    const d = date ? dayjs.utc(date) : dayjs.utc();
    return d.toDate();
  }

  static isDateOnlyInput(value) {
    return typeof value === 'string' && ISO_DATE_RE.test(value.trim());
  }

  /**
   * Strictly validate date/datetime query input (rejects 'not-a-date', '2026-02-31', etc.)
   */
  static isValidDateInput(value) {
    if (value instanceof Date) {
      return !Number.isNaN(value.getTime());
    }
    if (typeof value !== 'string') return false;
    const raw = value.trim();
    if (!raw) return false;

    if (ISO_DATE_RE.test(raw)) {
      return dayjs(raw, 'YYYY-MM-DD', true).isValid();
    }

    if (!ISO_DATETIME_RE.test(raw)) {
      return false;
    }

    const datePart = raw.slice(0, 10);
    if (!dayjs(datePart, 'YYYY-MM-DD', true).isValid()) {
      return false;
    }

    const parsed = new Date(raw);
    return !Number.isNaN(parsed.getTime());
  }

  /**
   * Parse a YYYY-MM-DD or ISO timestamp bound in UTC+7 (Asia/Ho_Chi_Minh) to a UTC Date.
   * Throws an Error with statusCode=400 on malformed non-empty date strings.
   */
  static parseUtc7Bound(value, isEndOfDay = false) {
    if (value === undefined || value === null) return null;
    if (typeof value === 'string' && value.trim() === '') return null;

    if (!DateTimeUtil.isValidDateInput(value)) {
      const err = new Error(`Định dạng ngày không hợp lệ: "${value}"`);
      err.statusCode = 400;
      throw err;
    }

    if (value instanceof Date) {
      return new Date(value.getTime());
    }

    const raw = value.trim();
    if (ISO_DATE_RE.test(raw)) {
      const timePart = isEndOfDay ? '23:59:59.999' : '00:00:00.000';
      const d = dayjs.tz(`${raw} ${timePart}`, 'YYYY-MM-DD HH:mm:ss.SSS', VN_TZ);
      return d.toDate();
    }

    // If timestamp lacks explicit timezone offset/Z, interpret in Asia/Ho_Chi_Minh
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) {
      const normalized = raw.replace('T', ' ');
      const d = dayjs.tz(normalized, VN_TZ);
      return d.toDate();
    }

    return new Date(raw);
  }

  /**
   * Validate and parse a { from, to } date range in UTC+7.
   * Throws an Error with statusCode=400 on invalid dates or if from > to.
   */
  static parseUtc7Range({ from, to } = {}) {
    const fromDate = DateTimeUtil.parseUtc7Bound(from, false);
    const toDate = DateTimeUtil.parseUtc7Bound(to, true);

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      const err = new Error('Ngày bắt đầu (from) không được lớn hơn ngày kết thúc (to)!');
      err.statusCode = 400;
      throw err;
    }

    const fromKey = fromDate ? DateTimeUtil.toUtc7DayKey(fromDate) : null;
    const toKey = toDate ? DateTimeUtil.toUtc7DayKey(toDate) : null;

    return {
      fromDate,
      toDate,
      fromKey,
      toKey,
      fromParam: fromDate ? (DateTimeUtil.isDateOnlyInput(from) ? fromKey : fromDate.toISOString()) : null,
      toParam: toDate ? (DateTimeUtil.isDateOnlyInput(to) ? toKey : toDate.toISOString()) : null
    };
  }

  /**
   * Convert any date input to Asia/Ho_Chi_Minh dayjs instance
   */
  static toUtc7(dateInput = null) {
    const d = dateInput ? dayjs.utc(dateInput) : dayjs.utc();
    return d.tz(VN_TZ);
  }

  /**
   * Format date as YYYY-MM-DD in Asia/Ho_Chi_Minh (UTC+7)
   */
  static toUtc7DayKey(dateInput) {
    return DateTimeUtil.toUtc7(dateInput).format('YYYY-MM-DD');
  }

  /**
   * Format date as ISO week YYYY-[W]WW in Asia/Ho_Chi_Minh (UTC+7)
   */
  static toUtc7WeekKey(dateInput) {
    const shifted = dayjs.utc(DateTimeUtil.toUtc7DayKey(dateInput));
    return `${shifted.isoWeekYear()}-W${String(shifted.isoWeek()).padStart(2, '0')}`;
  }

  /**
   * Format date as YYYY-MM in Asia/Ho_Chi_Minh (UTC+7)
   */
  static toUtc7MonthKey(dateInput) {
    return DateTimeUtil.toUtc7(dateInput).format('YYYY-MM');
  }

  /**
   * Format date into day/week/month bucket key in Asia/Ho_Chi_Minh (UTC+7)
   */
  static toUtc7BucketKey(dateInput, granularity = 'day') {
    if (granularity === 'week') return DateTimeUtil.toUtc7WeekKey(dateInput);
    if (granularity === 'month') return DateTimeUtil.toUtc7MonthKey(dateInput);
    if (granularity === 'year') {
      return DateTimeUtil.toUtc7DayKey(dateInput).slice(0, 4);
    }
    return DateTimeUtil.toUtc7DayKey(dateInput);
  }
}

module.exports = {
  dayjs,
  DateTimeUtil
};
