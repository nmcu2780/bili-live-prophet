import ProphetKit
import SwiftUI

@main
struct ProphetApp: App {
    var body: some Scene {
        WindowGroup {
            // 安全区由 Compose 自己处理
            ProphetView().ignoresSafeArea()
        }
    }
}

private struct ProphetView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> UIViewController { MainKt.MainViewController() }
    func updateUIViewController(_ controller: UIViewController, context: Context) {}
}
