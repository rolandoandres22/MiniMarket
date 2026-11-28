import mongoose from 'mongoose';

import { countCodePoints } from '../utils/productNormalize.js';

const { Schema } = mongoose;

/**
 * D13: documento único. El `_id` fijo sustituye a un campo `key` público,
 * garantiza que no pueda existir más de un documento y no se expone en JSON.
 */
export const BUSINESS_SETTINGS_ID = '000000000000000000000001';

/** Límites de §2.3, medidos en puntos de código (ADR-029/036). */
export const BUSINESS_SETTINGS_LIMITS = Object.freeze({
  name: Object.freeze({ min: 1, max: 150 }),
  address: Object.freeze({ min: 1, max: 200 }),
  phone: Object.freeze({ min: 1, max: 30 }),
  footer: Object.freeze({ min: 0, max: 500 })
});

function codePointRange({ min, max }) {
  return {
    validator(value) {
      if (value === undefined || value === null) {
        return true;
      }
      if (typeof value !== 'string') {
        return false;
      }
      const length = countCodePoints(value);
      return length >= min && length <= max;
    },
    message: `Debe tener entre ${min} y ${max} puntos de código`
  };
}

const businessSettingsSchema = new Schema(
  {
    // Default explícito: incluso una inserción directa por el modelo usa el _id
    // fijo, por lo que el índice único implícito impide un segundo documento.
    _id: { type: Schema.Types.ObjectId, default: BUSINESS_SETTINGS_ID },
    name: {
      type: String,
      required: true,
      trim: true,
      validate: codePointRange(BUSINESS_SETTINGS_LIMITS.name)
    },
    address: {
      type: String,
      required: true,
      trim: true,
      validate: codePointRange(BUSINESS_SETTINGS_LIMITS.address)
    },
    phone: {
      type: String,
      required: true,
      trim: true,
      validate: codePointRange(BUSINESS_SETTINGS_LIMITS.phone)
    },
    footer: {
      type: String,
      trim: true,
      validate: codePointRange(BUSINESS_SETTINGS_LIMITS.footer)
    }
  },
  {
    timestamps: true,
    toJSON: {
      transform(doc, ret) {
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

export const BusinessSettingsModel =
  mongoose.models.BusinessSettings || mongoose.model('BusinessSettings', businessSettingsSchema);
