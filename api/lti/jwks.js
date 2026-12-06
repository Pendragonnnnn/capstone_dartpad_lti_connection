// "Public keyset URL" that Moodle asks for when adding the tool.
// The tool's own key is used for the LTI grade service (AGS): when an "LTI only" exam
// (adapter=off) is submitted, the website signs a token request with LTI_PRIVATE_KEY and
// Moodle checks it with the public key published here.
// Without LTI_PRIVATE_KEY the keyset is empty (launch still works, no grade comment).
const { toolKey } = require('./_lib');

module.exports = (req, res) => {
  const key = toolKey();
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({ keys: key ? [key.publicJwk] : [] }));
};
