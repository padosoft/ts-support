<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books;

use Padosoft\OpenApi\Client\CallOptions;
use Padosoft\OpenApi\Client\ClientEndpoint;
use Padosoft\OpenApi\Client\Connection;
use Padosoft\OpenApi\Client\Decode;
use Padosoft\OpenApi\Client\OperationCall;
use Padosoft\OpenApi\Client\Pages;
use Padosoft\OpenApi\Client\Result;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\CreateBook\CreateBookBody;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\DeleteBook\DeleteBookParams;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\EditBook\EditBookBody;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\EditBook\EditBookParams;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\Errors\BookAlreadyLent;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\GetBook\GetBookParams;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\ImportBooks\ImportBooksBody;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\ImportBooks\ImportBooksResult;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook\LendBookBody;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook\LendBookHeaders;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\LendBook\LendBookParams;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Books\ListBooks\ListBooksQuery;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas\Book;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas\BookPage;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas\CatalogStatus;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas\Loan;

final readonly class BooksApi
{
    public function __construct(private Connection $connection) {}

    /**
     * List books
     *
     * Lists the books one page at a time.
     *
     * `GET /books`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     *
     * @return Pages<BookPage, Book>
     */
    public function list(?ListBooksQuery $query = null, ?CallOptions $options = null): Pages
    {
        $endpoint = new ClientEndpoint('books.list', 'GET', '/books', [200]);

        return new Pages(
            'books.list',
            fn (?string $cursor): Result => $this->connection->result(
                $this->connection->call($endpoint, query: $query, options: $options, override: ['cursor' => $cursor]),
                static fn (mixed $body): BookPage => Decode::object(BookPage::class, $body),
            ),
            static fn (BookPage $page): array => $page->items,
            static fn (BookPage $page): ?string => is_string($page->nextCursor) ? $page->nextCursor : null,
            $query !== null && is_string($query->cursor) ? $query->cursor : null,
        );
    }

    /**
     * Add a book
     *
     * Adds a book.
     *
     * `POST /books`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     * - error `idempotency_key_missing`: This operation needs an Idempotency-Key header.
     * - error `idempotency_key_reused`: The Idempotency-Key was already used for a different request.
     * - error `idempotency_in_progress`: The first request with this Idempotency-Key is still running.
     *
     * @return Result<Book>
     */
    public function create(CreateBookBody $body, ?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.create', 'POST', '/books', [201], idempotent: true, approval: true);

        return $this->connection->result(
            $this->connection->call($endpoint, body: $body, options: $options),
            static fn (mixed $body): Book => Decode::object(Book::class, $body),
        );
    }

    /**
     * Import books
     *
     * Imports many books at once.
     *
     * `POST /books/imports`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     * - error `idempotency_key_missing`: This operation needs an Idempotency-Key header.
     * - error `idempotency_key_reused`: The Idempotency-Key was already used for a different request.
     * - error `idempotency_in_progress`: The first request with this Idempotency-Key is still running.
     *
     * @deprecated Add books one by one. Use books.create instead.
     *
     * @return OperationCall<ImportBooksResult>
     */
    public function import(ImportBooksBody $body, ?CallOptions $options = null): OperationCall
    {
        $endpoint = new ClientEndpoint('books.import', 'POST', '/books/imports', [202], idempotent: true, approval: true);

        return new OperationCall(
            $this->connection,
            $this->connection->call($endpoint, body: $body, options: $options),
            static fn (mixed $result): ImportBooksResult => Decode::object(ImportBooksResult::class, $result),
            $options,
        );
    }

    /**
     * Read the status
     *
     * Says how many books there are.
     *
     * `GET /books/status`
     *
     * @return Result<CatalogStatus>
     */
    public function status(?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.status', 'GET', '/books/status', [200]);

        return $this->connection->result(
            $this->connection->call($endpoint, options: $options),
            static fn (mixed $body): CatalogStatus => Decode::object(CatalogStatus::class, $body),
        );
    }

    /**
     * Get a book
     *
     * Reads one book.
     *
     * `GET /books/{book_id}`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     *
     * @return Result<Book>
     */
    public function get(GetBookParams $params, ?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.get', 'GET', '/books/{book_id}', [200]);

        return $this->connection->result(
            $this->connection->call($endpoint, params: $params, options: $options),
            static fn (mixed $body): Book => Decode::object(Book::class, $body),
        );
    }

    /**
     * Edit a book
     *
     * Changes a book.
     *
     * `PATCH /books/{book_id}`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     * - error `precondition_failed`: The record changed after you read it.
     * - error `precondition_required`: This operation needs an If-Match header.
     *
     * @return Result<Book>
     */
    public function edit(EditBookParams $params, EditBookBody $body, string $ifMatch, ?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.edit', 'PATCH', '/books/{book_id}', [200], approval: true);

        return $this->connection->result(
            $this->connection->call($endpoint, params: $params, body: $body, ifMatch: $ifMatch, options: $options),
            static fn (mixed $body): Book => Decode::object(Book::class, $body),
        );
    }

    /**
     * Delete a book
     *
     * Removes a book.
     *
     * `DELETE /books/{book_id}`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     * - error `precondition_failed`: The record changed after you read it.
     * - error `precondition_required`: This operation needs an If-Match header.
     *
     * @return Result<null>
     */
    public function delete(DeleteBookParams $params, string $ifMatch, ?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.delete', 'DELETE', '/books/{book_id}', [204]);

        return $this->connection->result(
            $this->connection->call($endpoint, params: $params, ifMatch: $ifMatch, options: $options),
            static fn (): null => null,
        );
    }

    /**
     * Lend a book
     *
     * Lends a book to a member.
     *
     * `POST /books/{book_id}/loans`
     * - error `unauthorized`: The request has no valid credentials.
     * - error `forbidden`: The caller is not allowed to do this.
     * - error `idempotency_key_missing`: This operation needs an Idempotency-Key header.
     * - error `idempotency_key_reused`: The Idempotency-Key was already used for a different request.
     * - error `idempotency_in_progress`: The first request with this Idempotency-Key is still running.
     * - error `book_already_lent`: Book is already lent
     *
     * @return Result<Loan>
     */
    public function lend(LendBookParams $params, LendBookBody $body, ?LendBookHeaders $headers = null, ?CallOptions $options = null): Result
    {
        $endpoint = new ClientEndpoint('books.lend', 'POST', '/books/{book_id}/loans', [201], idempotent: true, approval: true, errors: [BookAlreadyLent::CODE => BookAlreadyLent::class]);

        return $this->connection->result(
            $this->connection->call($endpoint, params: $params, body: $body, headers: $headers, options: $options),
            static fn (mixed $body): Loan => Decode::object(Loan::class, $body),
        );
    }
}
