import mongoose from 'mongoose';

import { normalizeCategoryName } from '../utils/normalize.js';

const { Schema } = mongoose;

const categorySchema = new Schema(
  {
    name: { type: String, required: true, maxlength: 100 },
    nameNormalized: { type: String, required: true, maxlength: 100, unique: true },
    description: { type: String, maxlength: 500 },
    isActive: { type: Boolean, required: true, default: true },
    // ADR-032: campo técnico de serialización por categoría. Nunca se expone.
    guardRevision: {
      type: Number,
      required: true,
      default: 0,
      validate: {
        validator: Number.isSafeInteger,
        message: 'Debe ser un entero seguro'
      }
    }
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      /**
       * Convierte el documento en JSON público con `id` en lugar de `_id`.
       * También quita `nameNormalized` y `guardRevision`, usados por la búsqueda
       * y el control de concurrencia, que no son datos del negocio.
       * @param {import('mongoose').Document} doc Documento original de Mongoose.
       * @param {Object} ret Representación plana que se va a serializar.
       * @returns {Object} La representación pública de la categoría.
       */
      transform(doc, ret) {
        ret.id = doc._id.toString();
        delete ret._id;
        delete ret.__v;
        delete ret.nameNormalized;
        delete ret.guardRevision;
        return ret;
      }
    }
  }
);

// El campo derivado se recalcula en cada guardado de documento. Los servicios
// además lo envían explícitamente en findByIdAndUpdate.
/**
 * Recalcula `nameNormalized` a partir de `name` antes de validar el documento.
 * Así el campo derivado nunca queda desactualizado al guardar el documento
 * completo, aunque el servicio no lo haya enviado explícitamente.
 * @returns {void} No devuelve valor; actualiza el documento a través de `this`.
 */
categorySchema.pre('validate', function deriveNameNormalized() {
  if (typeof this.name === 'string') {
    this.nameNormalized = normalizeCategoryName(this.name);
  }
});

export const CategoryModel = mongoose.models.Category || mongoose.model('Category', categorySchema);
