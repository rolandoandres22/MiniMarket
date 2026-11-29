import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SALE_NUMBER_COUNTER_KEY = 'saleNumber';

const counterSchema = new Schema(
  {
    key: { type: String, required: true },
    sequence: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      validate: Number.isSafeInteger
    }
  },
  { timestamps: false }
);

// IMPORTANTE: el índice único por `key` deja un solo emisor de cada secuencia.
// La numeración avanza con un incremento atómico sobre ese documento, sin leer
// y escribir por separado, para que dos ventas concurrentes no repitan número.
// Un solo emisor por clave. No se declara `unique` en el path para no duplicar
// el índice; la inicialización usa $setOnInsert y maneja E11000 de este índice.
counterSchema.index({ key: 1 }, { unique: true });

export const CounterModel = mongoose.models.Counter || mongoose.model('Counter', counterSchema);
