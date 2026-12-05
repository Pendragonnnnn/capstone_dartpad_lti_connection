// "Public keyset URL" that Moodle asks for when adding the tool.
// The tool's own key is only used for extra services (grade return / AGS, etc.),
// which this launch-only setup does not use. So we publish an empty keyset:
// Moodle's form gets a valid URL, and the launch itself never needs it.
module.exports = (req, res) => {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ keys: [] }));
};
