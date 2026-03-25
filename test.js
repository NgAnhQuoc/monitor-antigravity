const vscode = {
  window: Object.freeze({
    showErrorMessage: function() {}
  })
};
try {
  vscode.window.showErrorMessage = function() {};
  console.log("Success");
} catch(e) {
  console.log(e.message);
}
