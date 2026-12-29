// Stands in for UIKit when the account client is compiled on macOS for its test.
import Foundation

@MainActor
public final class UIDevice {
    public static let current = UIDevice()
    public let name = "Test iPhone"
}
