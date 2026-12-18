const mongoose = require('mongoose');

module.exports = async function connectDB() {
  if (!process.env.MONGO_URI || !process.env.MONGO_DB) {
    throw new Error('MongoDB configuration required');
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(process.env.MONGO_URI, {
    dbName: process.env.MONGO_DB,
    serverSelectionTimeoutMS: 6000,
    autoIndex: process.env.NODE_ENV !== 'production',
  });
  await Promise.all(Object.values(mongoose.models).map(model => model.init()));
};
