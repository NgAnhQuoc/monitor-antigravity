const { fetchLiveSnapshot } = require('./src/antigravityClient.js');
console.log('Starting...');
fetchLiveSnapshot().then(res => {
  console.log('Result:', JSON.stringify(res, null, 2));
}).catch(e => {
  console.error('Error:', e);
}).finally(() => {
  console.log('Done.');
});
