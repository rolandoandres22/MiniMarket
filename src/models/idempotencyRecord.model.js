import mongoose from 'mongoose';

const { Schema } = mongoose;

const idempotencyRecordSchema = new Schema(
  {
    scope: {
      type: String,
      required: true
    },
    key: {
      type: String,
      required: true
    },
    requestFingerprint: {
      type: String,
      required: true
    },
    fingerprintVersion: {
      type: String,
      required: true
    },
    // Referencia/datos para reproducir el resultado confirmado (Incremento 2
    // persistirá el resultado dentro de la transacción). Se mantienen flexibles
    // para no inventar estados ajenos al algoritmo transaccional aprobado.
    resultRef: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    resultStatus: {
      type: Number,
      default: undefined
    },
    resultBody: {
      type: Schema.Types.Mixed,
      default: undefined
    },
    createdAt: {
      type: Date,
      required: true,
      default: Date.now
    }
  },
  {
    // Sin TTL ni expiración automática (ADR-003). Solo createdAt explícito.
    timestamps: false,
    toJSON: {
      virtuals: true,
      /**
       * Expone el registro en JSON con `id` público y sin campos internos.
       * Conserva la huella de la request porque es la prueba de idempotencia.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación plana del registro.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        return ret;
      }
    }
  }
);

// IMPORTANTE: el índice único por (scope, key) impide que un reenvío con la misma
// clave produzca un segundo registro: la respuesta ya confirmada se recupera.
// No hay TTL ni expiración (ADR-003) para no perder la idempotencia con el tiempo.
idempotencyRecordSchema.index({ scope: 1, key: 1 }, { unique: true });

export const IdempotencyRecordModel =
  mongoose.models.IdempotencyRecord || mongoose.model('IdempotencyRecord', idempotencyRecordSchema);
